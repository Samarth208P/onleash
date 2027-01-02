import { checkDemo } from '../../apps/web/test/check-demo.mjs';
import {
  temporaryOwner,
  signInTestOwner,
  finishWalletLogin,
} from '../../apps/web/test/owner-wallet.mjs';
import { expirePendingActions } from '../../apps/api/dist/services/actions/index.js';
import { suspendGithubLogin } from '../../apps/api/dist/provider-suspension.js';
import {
  test,
  expect,
  type Page,
  type Locator,
  type BrowserContext,
  type Browser,
} from '@playwright/test';
import { randomBytes, randomUUID, generateKeyPairSync, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { buildApp } from '../../apps/api/dist/app.js';
import {
  connectDatabase,
  createOrganization,
  migrate,
  sha256,
} from '../../apps/api/dist/database.js';

async function closeApi(
  app: ReturnType<typeof buildApp>,
  sql: ReturnType<typeof connectDatabase>,
  admin: ReturnType<typeof connectDatabase>,
  schema: string,
) {
  // End lingering keep-alive sockets immediately so Fastify does not wait for requestTimeout (30s).
  app.server.closeAllConnections?.();
  await app.close();
  await sql.end({ timeout: 5 });
  await admin`DROP SCHEMA IF EXISTS ${admin(schema)} CASCADE`;
  await admin.end({ timeout: 5 });
}

test('workspace theme follows system changes and fits narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/demo');
  const theme = page.getByRole('combobox', { name: 'Workspace theme' });
  await expect(theme).toHaveValue('system');
  const demo = page.locator('.owner-demo');
  await expect(demo).toHaveCSS('background-color', 'rgb(16, 31, 48)');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await expect(theme).toHaveCSS('background-color', 'rgb(16, 31, 48)');
  await expect(demo.locator('.owner-review small')).toHaveCSS('color', 'rgb(192, 210, 229)');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(demo).toHaveCSS('background-color', 'rgb(220, 238, 255)');
  await page.setViewportSize({ width: 1100, height: 700 });
  await theme.selectOption('dark');
  await expect(theme).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(demo).toHaveCSS('background-color', 'rgb(16, 31, 48)');
});

test('workspace headings and theme controls remain legible in both schemes', async ({ page }) => {
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const route of ['/platform', '/demo']) {
        await page.goto(route);
        const heading = page.getByRole('heading', { level: 1 });
        const theme = page.getByRole('combobox', { name: 'Workspace theme' });
        await expect(heading).toBeVisible();
        await expect(theme).toBeVisible();
        const panel = page.locator(route === '/demo' ? '.owner-demo' : '.desk-poster');
        const background = await panel.evaluate((el) => getComputedStyle(el).backgroundColor);
        const title = await heading.evaluate((el) => getComputedStyle(el).color);
        // Narrow screens show the icon instead of the native select text.
        const control = width === 360 ? page.locator('.desk-theme svg') : theme;
        await expect(control).toBeVisible();
        const foreground = await control.evaluate((el) => getComputedStyle(el).color);
        const fill = await theme.evaluate((el) => getComputedStyle(el).backgroundColor);
        const context = `${route} ${width}px ${colorScheme}`;
        expect(contrastRatio(title, background), context).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(foreground, fill), context).toBeGreaterThanOrEqual(
          width === 360 ? 3 : 4.5,
        );
      }
    }
  }
});

test('demo decisions move keyboard focus to the result', async ({ page }) => {
  await page.goto('/demo');
  await page.waitForLoadState('networkidle');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const activity = page.getByRole('heading', { name: 'Activity', exact: true });
  await button('Approve once').press('Enter');
  await expect(activity).toBeFocused();
  await expect(page.getByText('Approved once · Simulated publication verified')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(button('Open sample receipt')).toBeFocused();
  await button('Revoke access').press('Enter');
  await expect(activity).toBeFocused();
  await expect(page.getByText('Access revoked. Future requests are blocked.')).toBeVisible();
  await button('Restart demo').press('Enter');
  await button('Reject').press('Enter');
  await expect(activity).toBeFocused();
  await expect(page.getByText('No comment was published.')).toBeVisible();
});

test('platform motion respects pointer and reduced-motion changes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const hero = page.locator('.h-hero');
  const start = hero.getByRole('link', { name: 'Manage agents', exact: true });
  await expect(hero.locator('a.btn.black')).toHaveCount(1);
  await expect(start).toHaveAttribute('href', '/platform');
  await expect(hero.getByRole('link', { name: 'Connect your app' })).toHaveAttribute(
    'href',
    '/platform/organizations',
  );
  await expect(
    page.getByRole('link', { name: 'Try with sample data', exact: true }),
  ).toHaveAttribute('href', '/demo');
  await expect(hero.locator('a[href="/setup"]')).toHaveCount(0);
  await expect(
    page.locator('a[href^="/dashboard"],a[href="/setup"]').filter({ hasNotText: /legacy/i }),
  ).toHaveCount(0);
  await start.click();
  const piece = page.locator('.desk-poster .desk-bot');
  await expect(piece).toBeVisible();
  await expect(piece.locator('img')).toHaveCSS('animation-name', 'sticker-pop, sticker-float');
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  await piece.hover();
  await page.mouse.down();
  await expect(piece).toHaveClass(/held/);
  const before = await piece.boundingBox();
  await page.mouse.move(before!.x + 12, before!.y + 60, { steps: 12 });
  // Check the drag before release, when inertia can still change the final position.
  await expect.poll(async () => (await piece.boundingBox())!.x).toBeLessThan(before!.x - 20);
  await page.mouse.up();
  await expect(piece).not.toHaveClass(/held/);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(piece.locator('img')).toHaveCSS('animation-name', 'none');
  await expect(piece).toHaveCSS('transform', 'none');
  await page.goto('/guide');
  await page.waitForLoadState('networkidle');
  const menu = page.getByRole('button', { name: 'Open menu' });
  await menu.press('Enter');
  await expect(page.getByRole('button', { name: 'Close menu' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of [
    '/platform',
    '/demo',
    '/guide',
    '/evidence',
    '/dashboard',
    '/setup',
    '/platform/organizations',
  ]) {
    await page.goto(path);
    await expect(page.locator('[id="main"]')).toHaveCount(1);
    await expect(page.locator('main h1').first()).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      path,
    ).toBeLessThanOrEqual(375);
    await expect(page.locator('.rise-mask span').first()).toHaveCSS('animation-name', 'none');
  }
});

type Session = { page: Page; context: BrowserContext; baseURL: string | undefined };
const narrow = {
  viewport: { width: 360, height: 800 },
  hasTouch: true,
  ...(process.env.ONLEASH_BROWSER === 'firefox' ? {} : { isMobile: true }),
};
async function checkControlNames(scope: Locator) {
  const controls = scope.locator(
    'button:visible, input:visible, select:visible, textarea:visible, a[href]:visible',
  );
  await expect(controls.first()).toBeVisible();
  for (const control of await controls.all()) {
    await expect(control).toHaveAccessibleName(/\S/);
  }
}

async function tabTo(control: Locator) {
  await expect(control).toBeVisible();
  for (let i = 0; i < 60; i++) {
    if (await control.evaluate((el) => el === document.activeElement)) break;
    await control.page().keyboard.press('Tab');
  }
  await expect(control).toBeFocused();
  const outline = await control.evaluate((el) => {
    const style = getComputedStyle(el);
    return (
      el.matches(':focus-visible') &&
      style.outlineStyle !== 'none' &&
      parseFloat(style.outlineWidth) > 0
    );
  });
  expect(outline, 'Visible keyboard focus on ' + control.toString()).toBe(true);
}
async function activate(control: Locator, touch: boolean) {
  if (!touch) {
    await tabTo(control);
    return control.page().keyboard.press('Enter');
  }
  await expect(control).toBeVisible();
  const bounds = await control.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return {
      left: box.left,
      right: box.right,
      width: document.documentElement.clientWidth,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      clipped: node.scrollWidth > node.clientWidth + 1,
    };
  });
  expect(bounds.overflow).toBeLessThanOrEqual(1);
  expect(bounds.left).toBeGreaterThanOrEqual(0);
  expect(bounds.right).toBeLessThanOrEqual(bounds.width + 1);
  expect(bounds.clipped).toBe(false);
  await control.tap();
}
for (const touch of [false, true]) {
  test.describe(touch ? 'Narrow touch' : 'Desktop', () => {
    if (touch) test.use(narrow);
    test(
      (touch ? '@touch-setup ' : '@keyboard-setup ') +
        '@agent-setup guides managed and external agents through explicit workspace consent',
      async ({ context, page, baseURL }) => agentSetup({ context, page, baseURL }, touch),
    );
    test(
      (touch ? '@touch-decision ' : '@keyboard-decision ') +
        '@approval-race two isolated sessions converge after competing decisions',
      async ({ browser, context, page, baseURL }) =>
        approvalRace({ browser, context, page, baseURL }, touch),
    );
  });
}

async function checkWorkspaceDialog(dialog: Locator, title: string) {
  await expect(dialog).toHaveAccessibleName(title);
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await checkControlNames(dialog);
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  await expect(close).toHaveCSS('width', '44px');
  await expect(close).toHaveCSS('height', '44px');
  const layout = await dialog.evaluate((node) => ({
    overflow: node.scrollWidth - node.clientWidth,
    smallFields: Array.from(
      node.querySelectorAll('input:not([type=checkbox],[type=radio]),textarea,select'),
    )
      .filter(
        (field) =>
          field.getClientRects().length && parseFloat(getComputedStyle(field).fontSize) < 16,
      )
      .map((field) => field.tagName),
  }));
  expect(layout).toEqual({ overflow: 0, smallFields: [] });
}

async function agentSetup({ context, page, baseURL }: Session, touch: boolean) {
  test.setTimeout(120000);
  page.setDefaultTimeout(10000);
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  if (!['localhost', '127.0.0.1'].includes(url.hostname))
    throw Error('Use disposable local PostgreSQL');
  const schema = 'browser_' + randomUUID().replaceAll('-', '');
  const admin = connectDatabase(url.href),
    sql = connectDatabase(url.href, schema);
  const app = buildApp({
    sql,
    publicUrl: 'http://127.0.0.1:3292',
    setupSecret: randomBytes(32).toString('hex'),
    signingKey: generateKeyPairSync('ed25519')
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString(),
    workflows: {
      runtime: {
        provision: async (id: string) => ({
          endpoint: 'https://runtime.example/' + id,
          public_key: generateKeyPairSync('ed25519')
            .publicKey.export({ type: 'spki', format: 'pem' })
            .toString(),
        }),
        execute: async () => {
          throw Error('No job execution expected');
        },
      },
    },
  });
  let failFirstRead = true;
  let hideConnections = false;
  let holdRefresh = false;
  let releaseRefresh!: () => void;
  const refreshGate = new Promise<void>((resolve) => {
    releaseRefresh = resolve;
  });
  let finishRead!: () => void;
  const slowRead = new Promise<void>((resolve) => {
    finishRead = resolve;
  });
  app.addHook('onRequest', async (request, reply) => {
    if (request.url.startsWith('/v1/platform/owner/connections')) {
      if (hideConnections) return reply.code(503).send({ error: { code: 'unavailable' } });
      if (holdRefresh) await refreshGate;
    }
    if (
      failFirstRead &&
      request.method === 'GET' &&
      request.url.startsWith('/v1/platform/events/')
    ) {
      failFirstRead = false;
      await slowRead;
      return reply.code(503).send({ error: { code: 'unavailable' } });
    }
  });
  try {
    await admin`CREATE SCHEMA ${admin(schema)}`;
    await migrate(sql);
    const address = await app.listen({ host: '127.0.0.1', port: 3292 });
    const org = await createOrganization(sql, 'North');
    const event = await fetch(address + '/v1/platform/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + org.api_key },
      body: JSON.stringify({
        name: 'Review docs',
        description: 'Review repository documentation',
        kind: 'task',
        resource: 'github:acme/docs',
        expires_at: new Date(Date.now() + 3600000).toISOString(),
        roles: [{ name: 'Reviewer', permissions: ['tasks:read'], max_calls: 2 }],
      }),
    });
    expect(event.status).toBe(201);
    const eventId = (await event.json()).id;
    const invitation = baseURL + '/platform/connect?event=' + eventId;
    await signInTestOwner(context, page, baseURL!, temporaryOwner());
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    async function fill(field: Locator, value: string) {
      if (!touch) await tabTo(field);
      await field.fill(value);
    }
    async function approve(name: string) {
      await expect(page.getByText('Step 2 of 2 · Review permissions')).toBeVisible();
      await expect(page.getByLabel('Agent', { exact: true })).toHaveCSS('appearance', 'none');
      await expect(
        page.getByRole('combobox', { name: 'Agent', exact: true }).locator('option:checked'),
      ).toContainText(name);
      await expect(button('Approve and connect')).toBeDisabled();
      const approval = page.getByRole('checkbox', { name: 'I approve exactly this access' });
      if (name === 'Managed Scout') {
        await expect(page).toHaveURL(/#agent=[a-f0-9-]{36}$/);
        await approval.check();
        await expect(button('Approve and connect')).toBeEnabled();
        const selection = await page.getByLabel('Agent', { exact: true }).inputValue();
        await page.reload();
        await expect(page.getByLabel('Agent', { exact: true })).toHaveValue(selection);
        await expect(approval).not.toBeChecked();
        await expect(button('Approve and connect')).toBeDisabled();
        expect(await sql`SELECT id FROM platform_connections`).toHaveLength(0);
      }
      await expect(approval).toHaveAccessibleDescription(
        new RegExp(
          'github:acme/docs.*tasks:read.*' +
            name +
            ' can make up to 2 calls across these permissions for North',
        ),
      );
      await expect(
        page.getByText(name + ' can make up to 2 calls across these permissions for North.'),
      ).toBeVisible();
      await expect(page.locator('.invite-scope time')).toHaveText(/GMT$/);
      await checkControlNames(page.getByRole('main'));
      await expect(page.getByText(/Revoking access stops new requests/)).toBeVisible();
      if (touch) await approval.tap();
      else {
        await tabTo(approval);
        await page.keyboard.press('Space');
      }
      await fill(page.getByLabel('Call limit'), '1');
      await expect(approval).not.toHaveAccessibleDescription(/Access details/);
      await expect(approval).not.toBeChecked();
      await expect(approval).toHaveAccessibleDescription(
        /can make up to 1 call across these permissions for North/,
      );
      await expect(button('Approve and connect')).toBeDisabled();
      await expect(
        page.getByText(name + ' can make up to 1 call across these permissions for North.'),
      ).toBeVisible();
      if (touch) await approval.tap();
      else {
        await tabTo(approval);
        await page.keyboard.press('Space');
      }
      await activate(button('Approve and connect'), touch);
      await expect(page.getByRole('heading', { name: 'Agent connected.' })).toBeVisible();
      const manage = page.getByRole('link', { name: 'Manage connection', exact: true });
      await expect(manage).toBeFocused();
      await expect(manage).toHaveAccessibleDescription(
        'Agent connected. Start work in the receiving app.',
      );
      await activate(manage, touch);
      await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    }
    await page.goto(invitation);
    await expect(page.getByText('Loading the organization’s request…')).toBeVisible();
    finishRead();
    await expect(page.getByText(/Service unavailable/)).toBeVisible();
    await activate(button('Retry invitation'), touch);
    await expect(page.getByText('Step 1 of 2 · Choose or create an agent')).toBeVisible();
    await activate(button('Create research agent'), touch);
    await fill(page.getByLabel('Research agent name'), 'Managed Scout');
    await activate(button('Create managed agent'), touch);
    await approve('Managed Scout');
    await expect(page.getByText(/Managed agent · 1 active/)).toBeVisible();
    await activate(button('Register agent'), touch);
    await checkWorkspaceDialog(page.getByRole('dialog'), 'Register external agent');
    const keys = generateKeyPairSync('ed25519');
    await fill(page.getByLabel('Agent name', { exact: true }), 'External Scout');
    await fill(page.getByLabel('Agent endpoint'), 'https://agent.example');
    await fill(
      page.getByLabel('Ed25519 public key'),
      keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    );
    await activate(button('Create ownership challenge'), touch);
    await activate(page.getByText('Signing challenge', { exact: true }), touch);
    const challenge = await page.getByRole('dialog').locator('pre').textContent();
    await fill(
      page.getByLabel('Agent signature'),
      sign(null, Buffer.from(challenge!), keys.privateKey).toString('base64url'),
    );
    await activate(button('Verify and register'), touch);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const invitationField = page.getByLabel('Workspace invitation link');
    if (touch) await invitationField.tap();
    await fill(invitationField, invitation);
    await expect(invitationField).toHaveValue(invitation);
    await activate(button('Review invitation'), touch);
    await approve('External Scout');
    await expect(page.getByText(/External agent · Key proof verified · 1 active/)).toBeVisible();
    expect(await sql`SELECT id FROM platform_connections`).toHaveLength(2);
    // Refreshing keeps the agents on screen while newer ones load.
    await page.goto('/platform#agents');
    const scout = page.getByRole('heading', { name: 'Managed Scout', exact: true });
    await expect(scout).toBeVisible();
    await scout.evaluate((node) => node.setAttribute('data-kept', ''));
    holdRefresh = true;
    await activate(button('Refresh'), touch);
    await expect(button('Refreshing…')).toBeDisabled();
    await expect(page.locator('[data-kept]')).toBeVisible();
    releaseRefresh();
    holdRefresh = false;
    await expect(button('Refresh')).toBeEnabled();
    await expect(page.locator('[data-kept]')).toBeVisible();
    // Without the connection list, the API's own refusal still explains the revocation.
    hideConnections = true;
    const [revoked, other] = await sql`SELECT agent_id FROM platform_connections ORDER BY agent_id`;
    await sql`UPDATE platform_connections SET revoked_at=now() WHERE agent_id=${revoked!.agent_id}`;
    await page.goto(invitation + '#agent=' + revoked!.agent_id);
    const choice = page.getByLabel('Agent', { exact: true });
    await expect(choice).toHaveValue(revoked!.agent_id);
    const consent = page.getByRole('checkbox', { name: 'I approve exactly this access' });
    await consent.check();
    await activate(button('Approve and connect'), touch);
    await expect(page.getByText(/Access was revoked.*new event/)).toBeVisible();
    await expect(button('Retry connection')).toHaveCount(0);
    await expect(consent).not.toBeChecked();
    await expect(consent).toBeDisabled();
    await choice.selectOption(other!.agent_id);
    await expect(consent).toBeEnabled();
    await expect(consent).not.toBeChecked();
    await choice.selectOption(revoked!.agent_id);
    await expect(consent).toBeDisabled();
    // With it, the owner is told before reviewing anything.
    hideConnections = false;
    await page.reload();
    await expect(page.getByText(/had its access to this event revoked/)).toBeVisible();
    await expect(consent).toBeHidden();
    await expect(button('Approve and connect')).toBeHidden();
    const expiredAt = new Date(Date.now() - 60000).toISOString();
    await sql`UPDATE platform_events SET expires_at=${expiredAt},
      input=jsonb_set(input,'{expires_at}',to_jsonb(${expiredAt}::text)) WHERE id=${eventId}`;
    await page.goto(invitation);
    await expect(page.getByText(/This event has closed/)).toBeVisible();
    await expect(button('Approve and connect')).toHaveCount(0);
  } finally {
    finishRead();
    releaseRefresh();
    await closeApi(app, sql, admin, schema);
  }
}

async function withGithubLogin(
  page: Page,
  baseURL: string,
  exercise: (sql: ReturnType<typeof connectDatabase>, lookups: () => number) => Promise<void>,
) {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  if (!['127.0.0.1', 'localhost'].includes(url.hostname))
    throw Error('Use local disposable PostgreSQL');
  const schema = 'github_' + randomUUID().replaceAll('-', '');
  const admin = connectDatabase(url.href);
  const sql = connectDatabase(url.href, schema);
  const app = buildApp({
    sql,
    githubLogin: { clientId: 'fixture', clientSecret: 'fixture', webOrigin: baseURL },
    signingKey: generateKeyPairSync('ed25519')
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
      .toString(),
    setupSecret: randomBytes(32).toString('hex'),
    publicUrl: 'http://127.0.0.1:3292',
  });
  const originalFetch = globalThis.fetch;
  const profile = 'https://api.github.com/user';
  let lookups = 0;
  const codes = new Set<string>();
  try {
    await admin`CREATE SCHEMA ${admin(schema)}`;
    await migrate(sql);
    await app.listen({ host: '127.0.0.1', port: 3292 });
    globalThis.fetch = async (input, init) => {
      if (input === 'https://github.com/login/oauth/access_token') {
        const body = init?.body;
        if (!(body instanceof URLSearchParams) || !codes.delete(body.get('code') ?? ''))
          return new Response(null, { status: 400 });
        return Response.json({ access_token: 'fixture' });
      }
      if (input === profile) {
        lookups++;
        return Response.json({ id: 42 });
      }
      return originalFetch(input, init);
    };
    await page.route('https://github.com/login/oauth/authorize**', async (route) => {
      const authorize = new URL(route.request().url());
      const callback = new URL('/auth/github/callback', baseURL);
      expect(authorize.searchParams.get('redirect_uri')).toBe(callback.href);
      callback.searchParams.set('state', authorize.searchParams.get('state')!);
      const code = randomUUID();
      codes.add(code);
      callback.searchParams.set('code', code);
      // WebKit cannot fulfill intercepted requests with a 302 response.
      await route.fulfill({
        contentType: 'text/html',
        body: `<script>location.replace(${JSON.stringify(callback.href)})</script>`,
      });
    });

    await exercise(sql, () => lookups);
  } finally {
    globalThis.fetch = originalFetch;
    await closeApi(app, sql, admin, schema);
  }
}

test('GitHub callback redirects keep authorization parameters private', async ({ request }) => {
  for (const path of [
    '/auth/github/callback',
    '/platform/github/callback',
    '/platform/github/verify',
  ]) {
    const response = await request.get(path + '?code=fixture-code&state=fixture-state', {
      maxRedirects: 0,
    });
    expect([302, 303, 307]).toContain(response.status());
    const headers = response.headers();
    expect(headers.location).toBeTruthy();
    expect(headers.location).not.toContain('fixture-');
    expect(headers['referrer-policy'], path).toBe('no-referrer');
    expect(headers['cache-control'], path).toContain('no-store');
    expect(headers['x-robots-tag'], path).toContain('noindex');
  }
});

test('@github-signup a returning GitHub owner keeps both workspaces without a wallet', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(10000);
  await withGithubLogin(page, baseURL!, async (sql, lookups) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const workspaces = page
      .getByRole('navigation', { name: 'Owner workspace' })
      .getByRole('link', { name: 'Workspaces' });
    const login = async () => {
      await button('Continue with GitHub').click();
      await workspaces.click();
    };
    await page.goto('/platform');
    await login();
    const [first] = await sql`SELECT id FROM platform_accounts`;
    if (!first) throw Error('Expected a fresh GitHub account');
    for (const name of ['Fern', 'Pine']) {
      await page.getByLabel('New organization name').fill(name);
      await button('Create organization').click();
      await button('Saved securely').click();
      await expect(button('Open ' + name)).toBeEnabled();
    }
    await button('Sign out').click();
    await expect(button('Continue with GitHub')).toBeVisible();
    expect(await sql`SELECT id FROM platform_sessions WHERE role='owner'`).toHaveLength(0);
    await login();
    expect(lookups()).toBe(2);
    expect(await sql`SELECT id FROM platform_accounts`).toEqual([first]);
    expect(await sql`SELECT account_id,provider FROM platform_identities`).toEqual([
      { account_id: first.id, provider: 'github' },
    ]);
    for (const name of ['Fern', 'Pine']) {
      await button('Open ' + name).click();
      await expect(page).toHaveURL('/platform/organizations');
      await expect(page.getByText(name + ' · owner', { exact: true })).toBeVisible();
      await page.getByRole('link', { name: 'Open platform', exact: true }).click();
      await workspaces.click();
      await expect(
        page.locator('.platform-row').filter({ hasText: 'Current workspace' }),
      ).toContainText(name);
    }
  });
});

test('@provider-recovery a suspended GitHub login offers recovery through the enrolled wallet', async ({
  context,
  page,
  baseURL,
}) => {
  test.setTimeout(60000);
  await withGithubLogin(page, baseURL!, async (sql, lookups) => {
    await signInTestOwner(context, page, baseURL!, temporaryOwner());
    const settings = page.getByRole('link', { name: 'Settings', exact: true });
    await settings.click();
    await page.getByRole('button', { name: 'Link GitHub' }).click();
    await expect(page.getByRole('button', { name: 'Disable lost GitHub sign-in' })).toBeVisible();
    const [account] = await sql`SELECT id FROM platform_accounts`;
    if (!account) throw Error('Owner account was not created');
    const incident = randomUUID();
    expect(
      await suspendGithubLogin(sql, [account.id, '42', incident, '--provider-confirmed']),
    ).toEqual({ changed: true });
    await page.goto('/platform');
    await page.getByRole('button', { name: 'Continue with GitHub' }).click();
    const alert = page.getByRole('alert').filter({ hasText: 'GitHub sign-in' });
    await expect(alert).toBeVisible();
    expect(lookups()).toBe(2);
    expect(await sql`SELECT id FROM platform_sessions WHERE role='owner'`).toHaveLength(0);
    await expect(alert).toContainText('linked passkey or wallet');
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      const { color, background } = await alert.evaluate((node) => {
        const style = getComputedStyle(node);
        return { color: style.color, background: style.backgroundColor };
      });
      expect(contrastRatio(color, background), colorScheme).toBeGreaterThanOrEqual(4.5);
    }
    await expect(alert).not.toContainText(/suspended|disabled/i);
    await expect(page.getByRole('button', { name: 'Use passkey' })).toBeVisible();
    await expect(page).toHaveURL('/platform');
    await finishWalletLogin(page);
    await expect(alert).toHaveCount(0);
    await settings.click();
    await expect(page.getByText(/Sign-in disabled/)).toBeVisible();
    await expect(page.locator('body')).not.toContainText(incident);
    // An authenticated owner must still see errors from a Settings link attempt.
    await page.goto('/platform?signin=failed#settings');
    await expect(alert).toBeVisible();
    await expect(page).toHaveURL('/platform#settings');
    // The callback notice renders before Settings finishes reading the account.
    await expect(page.getByText(/Sign-in disabled/)).toBeVisible();
    await expect(alert).toBeVisible();
    expect(
      await sql`SELECT a.id,s.login_method FROM platform_accounts a JOIN platform_sessions s ON s.owner=a.subject WHERE s.role='owner'`,
    ).toEqual([{ id: account.id, login_method: 'wallet' }]);
  });
});

// Each workflow runs against a fresh API and schema, with the same production limits.
const workspaceTest = test.extend<{
  workspace: {
    sql: ReturnType<typeof connectDatabase>;
    button: (name: string) => Locator;
    workspaces: Locator;
    pauseNextContext: () => void;
    waiting: Promise<void>;
    release: () => void;
  };
}>({
  workspace: async ({ page, context, baseURL }, use) => {
    test.setTimeout(120000);
    page.setDefaultTimeout(10000);
    const url = new URL(process.env.TEST_DATABASE_URL ?? '');
    if (!['127.0.0.1', 'localhost'].includes(url.hostname))
      throw Error('Use local disposable PostgreSQL');
    const schema = 'browser_' + randomUUID().replaceAll('-', '');
    const admin = connectDatabase(url.href);
    const sql = connectDatabase(url.href, schema);
    const app = buildApp({
      sql,
      signingKey: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString(),
      setupSecret: randomBytes(32).toString('hex'),
      publicUrl: 'http://127.0.0.1:3292',
    });
    let release!: () => void, entered!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const waiting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let delay = false;
    app.addHook('onRequest', async (req) => {
      if (delay && req.url.endsWith('/organization/context')) {
        delay = false;
        entered();
        await blocked;
      }
    });
    try {
      await admin`CREATE SCHEMA ${admin(schema)}`;
      await migrate(sql);
      await app.listen({ host: '127.0.0.1', port: 3292 });
      await signInTestOwner(context, page, baseURL!, temporaryOwner());
      const workspaces = page
        .getByRole('navigation', { name: 'Owner workspace' })
        .getByRole('link', { name: 'Workspaces' });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await workspaces.click();
      for (const name of ['North', 'South', 'West']) {
        await page.getByLabel('New organization name').fill(name);
        await button('Create organization').click();
        await expect(button('Open ' + name)).toBeDisabled();
        await button('Saved securely').click();
        await expect(button('Open ' + name)).toBeEnabled();
      }
      await expect(button('Create organization')).toBeDisabled();
      await use({
        sql,
        button,
        workspaces,
        pauseNextContext: () => {
          delay = true;
        },
        waiting,
        release,
      });
    } finally {
      release();
      await closeApi(app, sql, admin, schema);
    }
  },
});

workspaceTest(
  '@team-transfer two owners transfer control, revoke a key and remove a member',
  async ({ browser, page, context, baseURL, workspace }) => {
    const { sql, button, workspaces } = workspace;
    const guest = await browser.newContext({ baseURL });
    try {
      const recipient = await guest.newPage();
      await signInTestOwner(guest, recipient, baseURL!, temporaryOwner());
      await recipient.getByRole('link', { name: 'Workspaces' }).click();
      const account = recipient.getByText(/Your account ID for invitations/).locator('code');
      await expect(account).toHaveText(/^[a-f0-9-]{36}$/);
      const [west] = await sql`SELECT id FROM organizations WHERE name='West'`;
      if (!west) throw Error('Missing West fixture');
      // Exercise the same resource from both browser sessions, even when the UI hides it.
      const teamStatus = async (session: BrowserContext) => {
        const cookie = (await session.cookies()).find((c) => c.name === 'leash-platform-owner');
        if (!cookie) throw Error('Missing owner session');
        const response = await session.request.get(
          'http://127.0.0.1:3292/v1/platform/organizations/' + west.id + '/team',
          { headers: { authorization: 'Bearer ' + cookie.value }, maxRedirects: 0 },
        );
        return response.status();
      };
      expect(await Promise.all([teamStatus(context), teamStatus(guest)])).toEqual([200, 404]);
      await page.getByText('Manage team for West').click();
      await page.getByLabel('Recipient account ID').fill(await account.innerText());
      await button('Create invitation').click();
      await expect(page.getByText('Pending invitations (1)')).toBeVisible();
      await expect(page.getByText(/Each invitation reserves a seat/)).toBeVisible();
      await expect(page.getByText(/Only the owner can assign roles/)).toBeVisible();
      await recipient.goto(await page.getByLabel('Invitation link').inputValue());
      await recipient.getByRole('button', { name: 'Accept invitation' }).click();
      await expect(recipient.getByText('West · member', { exact: true })).toBeVisible();
      await button('Refresh team status').click();
      await expect(page.getByText('Pending invitations (0)')).toBeVisible();
      await expect(page.getByLabel('Invitation link')).toHaveCount(0);
      await expect(page.getByText(/Removing someone ends their workspace sessions/)).toBeVisible();
      await page.reload();
      await workspaces.click();
      await page.getByText('Manage team for West').click();
      page.on('dialog', (dialog) => void dialog.accept());
      await button('Make admin').click();
      await expect(button('Make member')).toBeVisible();
      expect(await teamStatus(guest)).toBe(200);
      recipient.on('dialog', (dialog) => void dialog.accept());
      await button('Offer ownership').click();
      await expect(button('Cancel transfer')).toBeVisible();
      const guestButton = (name: string) => recipient.getByRole('button', { name, exact: true });
      await guestButton('Refresh organizations').click();
      await guestButton('Accept ownership').click();
      await expect(recipient.getByText('West · owner', { exact: true })).toBeVisible();
      await button('Refresh organizations').click();
      await expect(page.getByText('West · member', { exact: true })).toBeVisible();
      await expect(page.getByText(/Ask an admin or owner to create events/).first()).toBeVisible();
      await guestButton('Revoke integration key').click();
      await expect(recipient.getByText(/Key revoked\./)).toBeVisible();
      await recipient.getByText('Manage team for West').click();
      await guestButton('Offer ownership').click();
      await expect(guestButton('Cancel transfer')).toBeVisible();
      await button('Refresh organizations').click();
      await button('Accept ownership').click();
      await expect(page.getByText('West · owner', { exact: true })).toBeVisible();
      await page.getByText('Manage team for West').click();
      await button('Remove member').click();
      await expect(page.getByText(/1 member · 0 reserved/)).toBeVisible();
      expect(await Promise.all([teamStatus(context), teamStatus(guest)])).toEqual([200, 404]);
      const history = page.getByRole('region', { name: 'Team history for West' });
      await expect(history.getByText('Remove member · Allowed')).toBeVisible();
      await expect(history.getByText('Accept invitation · Allowed')).toBeVisible();
      await history.getByText('Account and target IDs').first().click();
      await expect(
        history.getByText(await account.innerText(), { exact: true }).first(),
      ).toBeVisible();
      await recipient.reload();
      await recipient.getByRole('link', { name: 'Workspaces' }).click();
      await expect(
        recipient.getByText(/Your account ID for invitations/).locator('code'),
      ).toHaveText(/^[a-f0-9-]{36}$/);
      await expect(recipient.getByRole('button', { name: 'Open West' })).toHaveCount(0);
    } finally {
      await guest.close();
    }
  },
);

workspaceTest(
  '@workspace an owner creates and switches between isolated workspaces',
  async ({ page, context, workspace }) => {
    const { sql, button, workspaces, pauseNextContext, waiting, release } = workspace;
    await sql`INSERT INTO platform_events(id,organization_id,input,expires_at)
      SELECT gen_random_uuid(),id,jsonb_build_object('name',name || ' only','roles','[]'::jsonb,
        'expires_at',now() + interval '1 day'),now() + interval '1 day' FROM organizations`;
    await sql`UPDATE platform_memberships m SET role=CASE WHEN o.name='North' THEN 'admin' ELSE 'member' END
        FROM organizations o WHERE o.id=m.organization_id AND o.name IN ('North','South')`;
    await page.reload();
    await workspaces.click();
    await expect(button('Rotate integration key')).toHaveCount(1);
    await expect(button('Create organization')).toBeEnabled();
    const tab = await context.newPage();
    tab.setDefaultTimeout(10000);
    await tab.goto('/platform');
    await tab.getByRole('link', { name: 'Workspaces' }).click();
    await button('Open West').click();
    await expect(page.getByRole('heading', { name: 'West only' })).toBeVisible();
    await expect(page.getByText('West · owner', { exact: true })).toBeVisible();
    await expect(tab.getByText('Current workspace')).toBeVisible();
    await expect(
      tab.locator('.platform-row').filter({ hasText: 'Current workspace' }),
    ).toContainText('West');
    pauseNextContext();
    await button('Refresh').click();
    await waiting;
    await tab.getByRole('button', { name: 'Open South' }).click();
    await expect(tab.getByRole('heading', { name: 'South only' })).toBeVisible();
    await expect(tab.getByText('South · member', { exact: true })).toBeVisible();
    await expect(page.getByText('Checking organization access…')).toBeVisible();
    release();
    await expect(page.getByText('South · member', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'West only' })).toHaveCount(0);
    await expect(button('Create event')).toHaveCount(0);
    await tab.close();
    await page.goto('/platform');
    await workspaces.click();
    for (const [name, role] of [
      ['North', 'admin'],
      ['South', 'member'],
    ] as const) {
      await button('Open ' + name).click();
      await expect(page.getByText(name + ' · ' + role, { exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: name + ' only' })).toBeVisible();
      await expect(page.getByRole('heading', { name: / only$/ })).toHaveCount(1);
      await expect(button('Create event')).toHaveCount(role === 'member' ? 0 : 1);
      await expect(page.getByRole('heading', { name: 'Workspace usage' })).toHaveCount(
        role === 'member' ? 0 : 1,
      );
      await page.reload();
      await expect(page.getByText(name + ' · ' + role, { exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: name + ' only' })).toBeVisible();
      if (role === 'admin') {
        await activate(button('Create event'), false);
        const dialog = page.getByRole('dialog');
        await expect(dialog).toContainText('Creating in North');
        await checkWorkspaceDialog(dialog, 'Create event');
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(button('Create event')).toBeFocused();
        await expect(page.getByText(/50 of 50 executions left/)).toBeVisible();
        await expect(page.getByText(/10 of 10 comments left/)).toBeVisible();
      }
      await expect(page.getByRole('link', { name: 'Qualification requests' })).toHaveCount(
        role === 'member' ? 0 : 1,
      );
      if (role === 'admin') {
        await sql`UPDATE platform_memberships SET role='member' WHERE role='admin'`;
        await button('Refresh').click();
        await expect(page.getByText('North · member', { exact: true })).toBeVisible();
        await expect(button('Create event')).toHaveCount(0);
      }
      await page.goto('/platform');
      await workspaces.click();
      await expect(
        page.locator('.platform-row').filter({ hasText: 'Current workspace' }),
      ).toContainText(name);
    }
  },
);

test('@archive owner renames and archives a workspace with read-only history', async ({
  page,
  context,
  baseURL,
}) => {
  page.setDefaultTimeout(8000);
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  if (!['127.0.0.1', 'localhost'].includes(url.hostname))
    throw Error('Use local disposable PostgreSQL');
  const schema = 'browser_' + randomUUID().replaceAll('-', '');
  const admin = connectDatabase(url.href);
  const sql = connectDatabase(url.href, schema);
  const app = buildApp({
    sql,
    signingKey: generateKeyPairSync('ed25519')
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
      .toString(),
    setupSecret: randomBytes(32).toString('hex'),
    publicUrl: 'http://127.0.0.1:3292',
  });

  try {
    await admin`CREATE SCHEMA ${admin(schema)}`;
    await migrate(sql);
    await app.listen({ host: '127.0.0.1', port: 3292 });
    await signInTestOwner(context, page, baseURL!, temporaryOwner());
    const workspaces = page
      .getByRole('navigation', { name: 'Owner workspace' })
      .getByRole('link', { name: 'Workspaces' });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await expect(button('Register agent')).toHaveCount(0);
    await expect(page.getByText('Available services')).toHaveCount(0);
    await workspaces.click();
    await expect(page.getByText('Available services')).toHaveCount(0);
    await page.getByRole('link', { name: 'Developer tools', exact: true }).click();
    await expect(page.getByText('Available services')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Integration examples' })).toHaveAttribute(
      'href',
      /examples\/integrations$/,
    );
    await expect(page.getByLabel('New organization name')).toHaveCount(0);
    await workspaces.click();
    await expect(page.getByRole('heading', { name: 'Your organizations' })).toBeVisible();
    await page.getByLabel('New organization name').fill('West');
    await button('Create organization').click();
    await button('Saved securely').click();
    await page.getByText('Workspace settings for West').click();
    await page.getByLabel('Workspace name', { exact: true }).fill('West archive');
    await button('Rename workspace').click();
    await page.getByText('Workspace settings for West archive').click();

    page.once('dialog', (dialog) => void dialog.accept('West archive'));
    await button('Archive workspace').click();
    await page.getByText('Archived workspaces (1)').click();
    await page.getByText('Archived history for West archive').click();
    await expect(page.getByText('Archive workspace · Allowed')).toBeVisible();
    await expect(button('Open West archive')).toHaveCount(0);
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    const pending = page.waitForEvent('download', { timeout: 10000 });
    await button('Download account profile').click();
    const file = await pending;
    expect(file.suggestedFilename()).toBe('onleash-profile.json');
    const exported = JSON.parse(await readFile(await file.path(), 'utf8'));
    expect(exported).toMatchObject({
      version: 1,
      workspaces: [{ name: 'West archive', role: 'owner', archived_at: expect.any(String) }],
    });
    expect(Object.keys(exported).sort()).toEqual([
      'account_id',
      'agents',
      'created_at',
      'exported_at',
      'identities',
      'version',
      'workspaces',
    ]);
    page.once('dialog', (dialog) => void dialog.dismiss());
    await button('Delete account').click();
    expect(await sql`SELECT 1 FROM platform_accounts WHERE deleted_at IS NULL`).toHaveLength(1);
    page.once('dialog', (dialog) => void dialog.accept());
    await button('Delete account').click();
    await expect(page).toHaveURL(/\/platform$/);
    expect(await sql`SELECT 1 FROM platform_accounts WHERE deleted_at IS NOT NULL`).toHaveLength(1);
    expect(await sql`SELECT 1 FROM platform_sessions WHERE role='owner'`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM organizations WHERE archived_at IS NOT NULL`).toHaveLength(1);
  } finally {
    await closeApi(app, sql, admin, schema);
  }
});

test('@export owner downloads both redacted formats across pages and recovers from cancellation and errors', async ({
  browserName,
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(150000);
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  if (!['127.0.0.1', 'localhost'].includes(url.hostname))
    throw Error('Use local disposable PostgreSQL');
  const schema = 'browser_' + randomUUID().replaceAll('-', '');
  const admin = connectDatabase(url.href);
  const sql = connectDatabase(url.href, schema);
  const operator = temporaryOwner();
  const owner = operator.address.toLowerCase();
  const agent = randomUUID(),
    event = randomUUID(),
    connection = randomUUID();
  let mode: 'cancel' | 'fail' | 'limited' | 'ok' = 'cancel';
  const profile = process.env.ONLEASH_PROFILE_EXPORT === '1';
  if (profile && browserName !== 'chromium') throw Error('Export profiling requires Chromium');
  const session = browserName === 'chromium' ? await context.newCDPSession(page) : null;
  if (profile) await session!.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const app = buildApp({
    sql,
    signingKey: generateKeyPairSync('ed25519')
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
      .toString(),
    setupSecret: randomBytes(32).toString('hex'),
    publicUrl: 'http://127.0.0.1:3292',
  });
  try {
    await admin`CREATE SCHEMA ${admin(schema)}`;
    await migrate(sql);
    const org = await createOrganization(sql, 'Example');
    await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key) VALUES(${agent},${owner},'Scout','','https://example.org','example')`;
    await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES(${event},${org.organization_id},'{"name":"Docs"}',now()+interval '1 hour')`;
    await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at) VALUES(${connection},${agent},${event},'docs','["github:repo"]','github:private/docs',10,now()+interval '1 hour')`;
    await sql`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason,created_at)
      SELECT gen_random_uuid(),${connection},i::text,'hash','github:repo','private',i%2=0,'sensitive',now()-interval '1 hour' FROM generate_series(1,505) i`;
    app.addHook('onRequest', async (req, reply) => {
      if (!req.url.includes('/export?') || !req.url.includes('cursor=')) return;
      if (mode === 'cancel') await new Promise((resolve) => setTimeout(resolve, 1500));
      if (mode === 'limited') return reply.code(429).send({ error: { message: 'Rate limited' } });
      if (mode === 'fail')
        return reply.code(503).send({ error: { message: 'Test page unavailable' } });
    });
    await app.listen({ host: '127.0.0.1', port: 3292 });
    const res = await signInTestOwner(context, page, baseURL!, operator);
    expect(res?.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const nav = page.getByRole('navigation', { name: 'Owner workspace' });
    for (const title of [
      'Agents',
      'Approvals',
      'Activity',
      'Settings',
      'Approvals',
      'Workspaces',
      'Agents',
    ]) {
      await nav.getByRole('link', { name: title, exact: true }).click();
      const heading = page.getByRole('heading', { level: 1, name: title, exact: true });
      await expect(heading).toBeVisible();
      const scene = page.locator('.desk-heading');
      await expect(scene).toHaveCount(1);
      await expect(page.locator('.desk-body > .desk-panel-view')).toHaveCount(1);
      await expect(scene.locator('img')).toHaveCSS('animation-name', 'sticker-pop, sticker-float');
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('View profile').click();
    await expect(page.getByText(/Export all 505 decisions/)).toBeVisible();
    await page.getByText('Repository summary accuracy', { exact: true }).click();
    await expect(page.getByText('No versioned comparisons in this period.')).toBeVisible();
    const downloads: string[] = [];
    page.on('download', (d) => downloads.push(d.suggestedFilename()));
    if (profile) {
      await button('Export period as CSV').evaluate((element) => {
        element.addEventListener('click', () => performance.mark('export-click'), { once: true });
      });
    }
    await button('Export period as CSV').click();
    if (profile) {
      await expect(button('Stop after this page')).toBeVisible();
      const metrics = await page.evaluate(() => ({
        loadMs: performance.getEntriesByType('navigation')[0].duration,
        feedbackMs: performance.measure('export-feedback', 'export-click').duration,
      }));
      console.log('Chromium 4x CPU slowdown', metrics);
    }
    await expect(page.getByText(/Preparing 500 of 505/)).toBeVisible();
    await button('Stop after this page').click();
    mode = 'fail';
    await button('Export period as CSV').click();
    await expect(page.getByText(/Service unavailable. Wait a moment/)).toBeVisible();
    await expect(page.getByText('Test page unavailable')).toHaveCount(0);
    mode = 'limited';
    await button('Export period as CSV').click();
    await expect(page.getByText(/Export limit reached/)).toBeVisible();
    await button('Cancel export').click();
    expect(downloads).toHaveLength(0);
    mode = 'ok';
    await button('30 days').click();
    for (const format of ['JSON', 'CSV']) {
      const pending = page.waitForEvent('download');
      await button('Export period as ' + format).click();
      const result = await pending;
      const data = await readFile(await result.path(), 'utf8');
      expect(data).not.toMatch(/private|sensitive|connection_id/);
      if (format === 'JSON') {
        const records = JSON.parse(data);
        expect(records).toHaveLength(505);
        expect(records.filter((r: { allowed: boolean }) => r.allowed)).toHaveLength(252);
      } else expect(data.split('\r\n')).toHaveLength(506);
    }
    expect(downloads).toHaveLength(2);
    await sql`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason,created_at)
      SELECT gen_random_uuid(),${connection},i::text,'hash','github:repo','private',i%2=0,'sensitive',now()-interval '1 hour' FROM generate_series(506,20007) i`;
    await button('7 days').click();
    const files = page.getByRole('combobox', { name: 'File' });
    const heap = async () => (session ? (await session.send('Runtime.getHeapUsage')).usedSize : 0);
    const baseline = await heap();
    let peak = baseline;
    const ids = new Set<string>();
    try {
      for (const part of [0, 1]) {
        await files.selectOption(String(part), { timeout: 15000 });
        const next = page.waitForEvent('download', { timeout: 45000 });
        await button('Export period as JSON').click();
        let finished = false;
        const download = await Promise.all([
          next.finally(() => {
            finished = true;
          }),
          (async () => {
            while (session && !finished) {
              peak = Math.max(peak, await heap());
              await new Promise((resolve) => setTimeout(resolve, 100));
            }
          })(),
        ]);
        const file = download[0];
        expect(file.suggestedFilename()).toContain('part-' + (part + 1));
        const data = await readFile(await file.path(), 'utf8');
        expect(data).not.toMatch(/private|sensitive|connection_id/);
        const records = JSON.parse(data) as { id: string }[];
        expect(records).toHaveLength(part === 0 ? 20000 : 7);
        for (const record of records) ids.add(record.id);
      }
      expect(ids.size).toBe(20007);
      const expected = await sql<
        { id: string }[]
      >`SELECT id FROM platform_decisions WHERE connection_id=${connection}`;
      expect(expected).toHaveLength(ids.size);
      expect(expected.every((row) => ids.has(row.id))).toBe(true);
      if (session) console.log('Export Chromium JS heap bytes', { baseline, peak });
    } finally {
      await session?.detach();
    }
  } finally {
    await closeApi(app, sql, admin, schema);
  }
});

async function approvalRace(
  { browser, context, page, baseURL }: Session & { browser: Browser },
  touch: boolean,
) {
  test.setTimeout(90000);
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  if (!['localhost', '127.0.0.1'].includes(url.hostname))
    throw Error('Use local disposable PostgreSQL');
  const schema = 'approval_' + randomUUID().replaceAll('-', '');
  const admin = connectDatabase(url.href);
  const sql = connectDatabase(url.href, schema);
  const owner = temporaryOwner();
  const other = await browser.newContext({
    baseURL,
    ...(touch ? { ...narrow, viewport: { width: 390, height: 844 } } : {}),
  });
  const second = await other.newPage();
  const app = buildApp({
    sql,
    publicUrl: 'http://127.0.0.1:3292',
    setupSecret: randomBytes(32).toString('hex'),
    signingKey: generateKeyPairSync('ed25519')
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
      .toString(),
  });
  const statuses: number[] = [];
  let staleId: string | undefined;
  let arrivals = 0;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  app.addHook('onRequest', async (req) => {
    if (staleId && req.url.endsWith('/' + staleId + '/decision')) {
      arrivals++;
      await hold;
    }
  });
  app.addHook('onResponse', async (req, reply) => {
    if (req.url.endsWith('/decision')) statuses.push(reply.statusCode);
  });
  const options = {
    ONLEASH_ACTIONS_ENABLED: 'true',
    ONLEASH_GITHUB_APP_ID: '123',
    ONLEASH_GITHUB_PRIVATE_KEY: 'expiry-only-fixture',
    LEASH_EXTERNAL_WORKER: 'true',
  };
  const restore = Object.keys(options).map((key) => [key, process.env[key]] as const);
  try {
    Object.assign(process.env, options);
    await admin`CREATE SCHEMA ${admin(schema)}`;
    await migrate(sql);
    const address = await app.listen({ host: '127.0.0.1', port: 3292 });
    const org = await createOrganization(sql, 'North');
    const agent = randomUUID(),
      event = randomUUID(),
      grant = randomUUID(),
      token = randomBytes(32).toString('base64url');
    await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,allow_issues,allow_comments) VALUES (${org.organization_id},123,11,'acme/docs',1,true,true)`;
    await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key) VALUES(${agent},${owner.address.toLowerCase()},'Scout','','','fixture')`;
    await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES(${event},${org.organization_id},'{"name":"Docs"}',now()+interval '1 hour')`;
    await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at) VALUES(${grant},${agent},${event},'docs','["github:comment"]','github:acme/docs',4,now()+interval '1 hour')`;
    await sql`INSERT INTO platform_tokens(token_hash,connection_id,expires_at) VALUES(${sha256(token)},${grant},now()+interval '1 hour')`;
    async function propose(body: string) {
      const response = await fetch(address + '/v1/platform/actions', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + org.api_key,
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({
          connection_id: grant,
          access_token: token,
          action: 'github:comment',
          repo: 'acme/docs',
          issue: 42,
          body,
        }),
      });
      expect(response.status).toBe(202);
      return (await response.json()).id as string;
    }
    const id = await propose('Review this exact text.');
    await Promise.all([
      signInTestOwner(context, page, baseURL!, owner),
      signInTestOwner(other, second, baseURL!, owner),
    ]);
    for (const tab of [page, second]) {
      await activate(tab.getByRole('link', { name: '1 request needs approval' }), touch);
      await expect(tab.getByText('Review this exact text.', { exact: true })).toBeVisible();
      await expect(tab.getByText(/Workspace integration · Workspace/)).toBeVisible();
      await expect(tab.getByText(/4 of 4 calls left/)).toBeVisible();
      const review = tab.getByRole('article').filter({ hasText: 'Review this exact text.' });
      await expect(review.getByRole('button', { name: 'Approve once', exact: true })).toBeEnabled();
      await expect(review.getByRole('button', { name: 'Reject', exact: true })).toBeEnabled();
      await checkControlNames(review);
      await expect(tab.getByText('GitHub · acme/docs #42', { exact: true })).toBeVisible();
      await expect(
        tab.getByText(/Revoking access later leaves the comment in place/),
      ).toBeVisible();
    }
    if (!touch) {
      await checkDemo(context, baseURL!);
      expect(statuses).toEqual([]);
      await expect(page.getByText('Review this exact text.', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Approve once', exact: true })).toBeEnabled();
    }
    const accept = page.getByRole('button', { name: 'Approve once', exact: true });
    const reject = second.getByRole('button', { name: 'Reject', exact: true });
    if (touch) await Promise.all([activate(accept, true), activate(reject, true)]);
    else {
      await Promise.all([tabTo(accept), tabTo(reject)]);
      await Promise.all([page.keyboard.press('Enter'), second.keyboard.press('Enter')]);
    }
    await expect.poll(() => statuses.slice().sort()).toEqual([200, 409]);
    const decisions =
      await sql`SELECT state FROM platform_action_transitions WHERE action_id=${id} AND state IN ('approved','rejected')`;
    expect(decisions).toHaveLength(1);
    for (const tab of [page, second])
      await expect(tab.getByRole('link', { name: '1 request needs approval' })).toHaveCount(0);
    const approved = decisions[0]!.state === 'approved';
    const loser = approved ? second : page;
    await expect(loser.getByText(/This request changed/)).toBeVisible();
    await loser.getByRole('button', { name: 'All outcomes', exact: true }).click();
    for (const tab of [page, second]) {
      await expect(
        tab.getByText(
          approved ? 'Approved once. Waiting for execution.' : 'You rejected this request.',
          { exact: true },
        ),
      ).toBeVisible();
      await expect(tab.getByRole('button', { name: 'Approve once', exact: true })).toHaveCount(0);
    }
    // Use a short-lived token so the proposal's original deadline stays immutable.
    await sql`UPDATE platform_tokens SET expires_at=now()+interval '8 seconds' WHERE token_hash=${sha256(token)}`;
    staleId = await propose('Time-sensitive request');
    for (const tab of [page, second]) {
      await tab.getByRole('button', { name: 'Refresh inbox' }).click();
      await expect(tab.getByText('Time-sensitive request', { exact: true })).toBeVisible();
    }
    // Hold both decisions in flight until the real expiry sweep wins.
    await Promise.all([activate(accept, touch), activate(reject, touch)]);
    await expect.poll(() => arrivals).toBe(2);
    await expect.poll(() => expirePendingActions(sql), { timeout: 12000 }).toBe(1);
    release();
    await expect.poll(() => statuses.slice(2)).toEqual([409, 409]);
    for (const tab of [page, second]) {
      await expect(tab.getByText(/This request changed/)).toBeVisible();
      await tab.getByRole('button', { name: 'Refresh inbox' }).click();
      const expired = tab.getByRole('article').filter({ hasText: 'Time-sensitive request' });
      await expect(expired).toContainText('Time ran out');
      await expect(expired.getByRole('button', { name: /Approve once|Reject/ })).toHaveCount(0);
    }
    expect(
      await sql`SELECT state FROM platform_action_transitions WHERE action_id=${staleId}
      AND state IN ('approved','rejected','expired')`,
    ).toEqual([{ state: 'expired' }]);
    await sql`INSERT INTO platform_actions(id,agent_id,organization_id,connection_id,token_hash,installation,idempotency_key,action,repo,issue,body,digest,state,expires_at,policy_version)
    VALUES(gen_random_uuid(),${agent},${org.organization_id},${grant},'fixture','123:11','needs-review','github:comment','acme/docs',42,'Check this outcome','fixture','manual_review',now()+interval '1 hour',1)`;
    await page.getByRole('link', { name: 'Agents', exact: true }).click();
    const notice = page.getByRole('link', { name: '1 unresolved action' });
    await notice.click();
    await page.getByRole('combobox', { name: 'Outcome' }).selectOption('not_found');
    await page
      .getByRole('textbox', { name: 'Evidence' })
      .fill('Checked fixture. No matching comment.');
    await page.getByRole('button', { name: 'Record review' }).click();
    await expect(page.getByText(/Observation saved/)).toBeVisible();
    await expect(notice).toHaveCount(0);
    expect(await sql`SELECT id FROM platform_action_attempts`).toHaveLength(0);
    await sql`INSERT INTO platform_actions(id,agent_id,organization_id,connection_id,token_hash,installation,idempotency_key,action,repo,issue,body,digest,state,expires_at,policy_version)
      SELECT gen_random_uuid(),${agent},${org.organization_id},${grant},'fixture','123:11','visual-'||outcome,
        'github:comment','acme/docs',42,'Visual fixture '||outcome,'fixture',outcome,now()+interval '1 hour',1
      FROM unnest(ARRAY['pending','approved','running','expired','cancelled','rejected','verified','unknown','manual_review','failed']) AS outcome`;
    await second.getByRole('button', { name: 'Refresh inbox' }).click();
    const theme = second.getByRole('combobox', { name: 'Workspace theme' });
    await second.emulateMedia({ colorScheme: 'dark' });
    await expect(theme).toHaveValue('system');
    const surface = second.locator('.desk-body');
    await expect(surface).toHaveCSS('background-color', 'rgb(16, 31, 48)');
    await checkDecisionLabels(second);
    await theme.selectOption('light');
    await expect(surface).toHaveCSS('background-color', 'rgb(220, 238, 255)');
    await checkDecisionLabels(second);
    await theme.selectOption('dark');
    await second.emulateMedia({ colorScheme: 'light' });
    await expect(surface).toHaveCSS('background-color', 'rgb(16, 31, 48)');
    await second.reload();
    await expect(theme).toHaveValue('dark');
    await theme.selectOption('system');
    await expect(surface).toHaveCSS('background-color', 'rgb(220, 238, 255)');
  } finally {
    release();
    for (const [key, value] of restore) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await other.close();
    await closeApi(app, sql, admin, schema);
  }
}

function contrastRatio(foreground: string, background: string) {
  function luminance(color: string) {
    const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
    if (!rgb) throw Error('Expected opaque sRGB, received ' + color);
    const [r, g, b] = rgb.slice(1).map((channel) => {
      const value = Number(channel) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  }
  const a = luminance(foreground),
    b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

async function checkDecisionLabels(page: Page) {
  const cards = page.locator('.owner-review').filter({ hasText: 'Visual fixture ' });
  await expect(cards).toHaveCount(10);
  const labels = cards.locator('.owner-meta .scope-state');
  await expect(labels).toHaveCount(10);
  for (const label of await labels.all()) await expect(label).toBeVisible();
  const samples = await labels.evaluateAll((nodes) => {
    return nodes.map((node) => {
      const style = getComputedStyle(node);
      return {
        state: node
          .closest('article')!
          .querySelector('blockquote')!
          .textContent!.replace('Visual fixture ', ''),
        label: (node as HTMLElement).innerText.toLowerCase(),
        animation: getComputedStyle(node, '::before').animationName,
        color: style.color,
        background: style.backgroundColor,
      };
    });
  });
  expect(new Set(samples.map((sample) => sample.state)).size).toBe(10);
  for (const sample of samples) {
    expect(sample.animation, sample.state).toBe('none');
    expect(contrastRatio(sample.color, sample.background), sample.state).toBeGreaterThanOrEqual(
      4.5,
    );
    if (sample.state === 'pending') expect(sample.label).toMatch(/^expires in \d+:\d{2}$/);
    else expect(sample.label).toBe(sample.state.replaceAll('_', ' '));
  }
}
