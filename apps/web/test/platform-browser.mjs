/* global document, innerWidth */
import { checkDemo } from './check-demo.mjs';
import { integration } from '../../../packages/sdk/dist/index.js';
import assert from 'node:assert/strict';
import process from 'node:process';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomUUID, randomBytes, sign } from 'node:crypto';
import { copyFile, writeFile, mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { Buffer } from 'node:buffer';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { temporaryOwner, signInTestOwner } from './owner-wallet.mjs';
import { chromium, expect } from '@playwright/test';
import { connectDatabase, createOrganization, migrate } from '../../api/dist/database.js';
import { createRuntime } from '../../../packages/agent/dist/server.js';
import { createPlatformRuntime } from '../../api/dist/services/platform-runtime.js';
import { runPlatformJobOnce } from '../../api/dist/platform-worker.js';
import { loadServiceEnvironment } from '../../../scripts/environment.mjs';

const url = new URL(process.env.TEST_DATABASE_URL ?? '');
assert.ok(
  ['localhost', '127.0.0.1'].includes(url.hostname),
  'Use disposable local PostgreSQL only',
);
const admin = connectDatabase(url.href),
  db = 'platform_' + randomUUID().replaceAll('-', ''),
  dir = await mkdtemp(join(tmpdir(), 'leash-platform-'));
const apiOrigin = 'http://127.0.0.1:3292',
  webOrigin = 'http://127.0.0.1:3290',
  portalOrigin = 'http://127.0.0.1:3291',
  runtimeOrigin = 'http://127.0.0.1:3293',
  researchOrigin = 'http://127.0.0.1:3294',
  runtimeSecret = randomBytes(32).toString('hex');
const processes = [];
let sql,
  browser,
  runtime,
  created = false;
const web = fileURLToPath(new URL('../', import.meta.url)),
  portal = fileURLToPath(new URL('../../sample-portal/', import.meta.url));
function start(args, cwd, env) {
  const child = spawn(process.execPath, args, {
    cwd,
    windowsHide: true,
    stdio: 'ignore',
    env: { ...process.env, ...env },
  });
  processes.push(child);
  return child;
}
async function ready(url, child) {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw Error('Server exited');
    if ((await globalThis.fetch(url).catch(() => null))?.ok) return;
    await delay(200);
  }
  throw Error('Server unavailable');
}
try {
  await admin`CREATE DATABASE ${admin(db)}`;
  created = true;
  url.pathname = '/' + db;
  sql = connectDatabase(url.href);
  await migrate(sql);
  runtime = createRuntime({
    origin: runtimeOrigin,
    secret: runtimeSecret,
    seed: randomBytes(32).toString('hex'),
  });
  await new Promise((resolve) => runtime.listen(3293, '127.0.0.1', resolve));
  const org = await createOrganization(sql, 'Open research hackathon'),
    pem = join(dir, 'sign.pem');
  await writeFile(
    pem,
    generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }),
    { mode: 0o600 },
  );
  const api = start([fileURLToPath(new URL('../../api/dist/index.js', import.meta.url))], web, {
    DATABASE_URL: url.href,
    DATABASE_SCHEMA: 'public',
    LEASH_SIGNING_KEY_FILE: pem,
    LEASH_SETUP_SECRET: randomBytes(32).toString('hex'),
    PUBLIC_API_URL: apiOrigin,
    HOST: '127.0.0.1',
    PORT: '3292',
    // The trial checks the queued UI before explicitly running each research job.
    LEASH_EXTERNAL_WORKER: 'true',
    LEASH_RUNTIME_URL: runtimeOrigin,
    LEASH_RUNTIME_SECRET: runtimeSecret,
  });
  await ready(apiOrigin + '/ready', api);
  const nextTrafficWindow = Date.now() + 61000;
  // Load the documented read preset without touching the developer's private .env.
  await copyFile(new URL('../../../.env.example', import.meta.url), join(dir, '.env'));
  const preset = await loadServiceEnvironment('portal', dir, {});
  const eventInput = {
    name: 'Open research sprint',
    description:
      'Read the event brief and submit a repository analysis. Access ends with the sprint.',
    kind: 'hackathon',
    resource: preset.LEASH_EVENT_RESOURCE,
    expires_at: new Date(Date.now() + 86400000).toISOString(),
    redirect_uri: portalOrigin + '/connect/callback',
    roles: [{ name: 'Researcher', permissions: ['tasks:read'], max_calls: 2 }],
  };
  const eventResponse = await globalThis.fetch(apiOrigin + '/v1/platform/events', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + org.api_key, 'content-type': 'application/json' },
    body: JSON.stringify(eventInput),
  });
  assert.equal(eventResponse.status, 201);
  const event = await eventResponse.json();
  const next = createRequire(import.meta.url).resolve('next/dist/bin/next');
  const webServer = start([next, 'start', '-H', '127.0.0.1', '-p', '3290'], web, {
    LEASH_API_URL: apiOrigin,
  });
  const portalServer = start([next, 'start', '-H', '127.0.0.1', '-p', '3291'], portal, {
    ...preset,
    LEASH_API_URL: apiOrigin,
    LEASH_WEB_URL: webOrigin,
    LEASH_PORTAL_URL: portalOrigin,
    LEASH_ORGANIZATION_KEY: org.api_key,
    LEASH_EVENT_ID: event.id,
  });
  await Promise.all([ready(webOrigin, webServer), ready(portalOrigin + '/connect', portalServer)]);
  browser = await chromium.launch(
    process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
  );
  const context = await browser.newContext({ reducedMotion: 'reduce' }),
    p = await context.newPage(),
    operator = temporaryOwner();
  await checkDemo(context, webOrigin);
  await signInTestOwner(context, p, webOrigin, operator);
  await p.locator('.desk-nav a[href="#agents"]').click();
  await p.getByText('Register agent', { exact: true }).click();
  const keys = generateKeyPairSync('ed25519');
  await p.getByLabel('Agent name', { exact: true }).fill('Atlas research agent');
  await p
    .getByLabel('What does it do?')
    .fill('Researches public repositories for event participants.');
  await p.getByLabel('Agent endpoint').fill('https://agent.example.com');
  await p
    .getByLabel('Ed25519 public key')
    .fill(keys.publicKey.export({ format: 'pem', type: 'spki' }).toString());
  await p.getByRole('button', { name: 'Create ownership challenge' }).click();
  await p.getByText('Signing challenge', { exact: true }).click();
  const challenge = await p.locator('pre.platform-code').innerText();
  await p
    .getByLabel('Agent signature')
    .fill(sign(null, Buffer.from(challenge), keys.privateKey).toString('base64url'));
  await p.getByRole('button', { name: 'Verify and register' }).click();
  await expect(p.getByRole('heading', { name: 'Atlas research agent', exact: true })).toBeVisible();
  const receiver = await context.newPage();
  await receiver.goto(portalOrigin + '/connect');
  const popupPromise = context.waitForEvent('page');
  await receiver.getByRole('button', { name: 'Connect with onleash' }).click();
  const popup = await popupPromise;
  await expect(popup.getByRole('heading', { name: 'Review access' })).toBeVisible();
  await expect(popup.getByText('Open research hackathon', { exact: true }).last()).toBeVisible();
  await expect(popup.getByText('tasks:read', { exact: true })).toBeVisible();
  await popup.getByRole('checkbox', { name: 'I approve exactly this access' }).check();
  await popup.getByRole('button', { name: 'Approve and connect' }).click();
  await expect(popup.getByRole('heading', { name: 'Your agent is connected.' })).toBeVisible();
  await popup.getByRole('button', { name: 'Return to the event' }).click();
  await expect(
    receiver.getByRole('button', { name: 'Read protected event resource' }),
  ).toBeVisible();
  await receiver.getByRole('button', { name: 'Read protected event resource' }).click();
  await expect(receiver.getByRole('status')).toContainText('your agent is authorized');
  // Exercise the same app boundary through the Node SDK with this synthetic session.
  const cookie = (await context.cookies(portalOrigin + '/connect')).find(
    (item) => item.name === 'leash-portal-connection',
  );
  assert.ok(cookie?.httpOnly);
  const client = integration(apiOrigin, org.api_key).connect(
    JSON.parse(decodeURIComponent(cookie.value)),
  );
  const operation = { action: 'tasks:read', resource: eventInput.resource };
  assert.equal(
    (await client.authorize({ ...operation, resource: 'task:outside' }, randomUUID())).allowed,
    false,
  );
  await p.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(p.getByText('1 of 2 authorized calls', { exact: false })).toBeVisible();
  const operationId = randomUUID();
  assert.equal((await client.authorize(operation, operationId)).allowed, true);
  const repeated = await client.authorize(operation, operationId);
  assert.ok(repeated.replay && !repeated.allowed);
  assert.equal((await client.authorize(operation, randomUUID())).reason, 'limit_reached');
  // Revoking asks for confirmation first.
  await p.getByText('Manage access', { exact: true }).click();
  await p.getByRole('button', { name: 'Revoke connection' }).click();
  await p.getByRole('button', { name: 'Confirm revocation' }).click();
  await expect(p.getByText('Revoked', { exact: true })).toBeVisible();
  assert.equal((await client.authorize(operation, randomUUID())).reason, 'inactive');
  await receiver.getByRole('button', { name: 'Read protected event resource' }).click();
  await expect(receiver.getByRole('status')).toContainText('Access denied: inactive');
  await p.getByRole('button', { name: 'Refresh', exact: true }).click();
  await p.locator('.desk-nav a[href="#activity"]').click();
  // Wrong resource, exhausted quota and both post-revocation requests.
  const denials = p.getByText('Denied: tasks:read', { exact: true });
  await expect(denials).toHaveCount(4);
  await expect(denials.first()).toBeVisible();
  await p.getByRole('button', { name: 'For organizations' }).click();
  await p.getByLabel('Organization API key').fill(org.api_key);
  await p.getByRole('button', { name: 'Open organization workspace' }).click();
  await expect(p.getByRole('heading', { name: 'Open research sprint', exact: true })).toBeVisible();
  // Event rules are published from a dialog.
  await p.getByRole('button', { name: 'Create event' }).click();
  await expect(p.getByLabel('Name', { exact: true })).toBeVisible();
  await expect(p.getByLabel('Exact resource identifier')).toHaveValue(preset.LEASH_EVENT_RESOURCE);
  await expect(p.getByLabel('Role name')).toHaveValue(preset.LEASH_EVENT_ROLE);
  await expect(p.getByLabel('Permissions (comma separated)')).toHaveValue(
    preset.LEASH_EVENT_ACTION,
  );
  await p.getByLabel('Name', { exact: true }).fill('Documentation task');
  await p.getByLabel('Rules and purpose').fill('Read documentation and return a summary.');
  await p.getByLabel('Exact resource identifier').fill('task:docs');
  await p.getByLabel('Permissions (comma separated)').fill('tasks:read, reports:read');
  await p.getByLabel('Integration callback URL').fill(portalOrigin + '/connect/callback');
  await p
    .getByLabel('Access ends')
    .fill(new Date(Date.now() + 86400000).toISOString().slice(0, 16));
  await p.getByRole('button', { name: 'Publish event rules' }).click();
  await expect(p.getByRole('heading', { name: 'Documentation task', exact: true })).toBeVisible();
  const task = p
    .locator('article')
    .filter({ has: p.getByRole('heading', { name: 'Documentation task', exact: true }) });
  await task.getByText('Integrate this event', { exact: true }).click();
  await task.getByLabel('Operation to check').selectOption('reports:read');
  await expect(task.locator('pre.platform-code')).toContainText('LEASH_EVENT_ACTION=reports:read');
  const organizationCookie = (await context.cookies()).find(
    (cookie) => cookie.name === 'leash-organization-session',
  );
  assert.ok(
    organizationCookie && organizationCookie.httpOnly && organizationCookie.value !== org.api_key,
  );
  assert.equal(organizationCookie.path, '/');
  await p.goto(webOrigin + '/dashboard');
  await expect(
    p.getByText('No requests yet. Create your first request above.', { exact: true }),
  ).toBeVisible();
  await p.goto(webOrigin + '/platform/organizations');
  await expect(p.getByRole('heading', { name: 'Your events and tasks' })).toBeVisible();
  const eventCard = p
    .locator('article')
    .filter({ has: p.getByRole('heading', { name: 'Open research sprint', exact: true }) });
  await eventCard.getByText('Integrate this event', { exact: true }).click();
  await expect(eventCard.locator('pre.platform-code')).toContainText(
    'REPLACE_WITH_YOUR_ORGANIZATION_KEY',
  );
  await expect(eventCard.locator('pre.platform-code')).toContainText(event.id);
  await expect(eventCard.locator('pre.platform-code')).toContainText(apiOrigin);
  await expect(eventCard.locator('pre.platform-code')).toContainText(
    'LEASH_PORTAL_URL=' + portalOrigin,
  );
  const output = fileURLToPath(new URL('../../../artifacts/platform', import.meta.url));
  await mkdir(output, { recursive: true });
  await p.screenshot({ path: join(output, 'organization-desktop.png'), fullPage: true });
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Mobile layout overflows',
  );
  await p.screenshot({ path: join(output, 'organization-mobile.png'), fullPage: true });
  await p.getByRole('button', { name: 'Disconnect organization', exact: true }).click();
  await expect(p.getByLabel('Organization API key')).toBeVisible();
  assert.equal(
    (
      await globalThis.fetch(apiOrigin + '/v1/platform/events', {
        headers: { authorization: 'Bearer ' + organizationCookie.value },
      })
    ).status,
    401,
  );
  await p.goto(webOrigin + '/dashboard');
  // With no session the dashboard opens the connection panel itself once its first load ends.
  await expect(
    p.getByText('Connect your workspace with its organization key to see your requests.', {
      exact: true,
    }),
  ).toBeVisible();
  await p.getByLabel('Organization key', { exact: false }).fill(org.api_key);
  await p.getByRole('button', { name: 'Connect workspace', exact: true }).click();
  await expect(
    p.getByText('No requests yet. Create your first request above.', { exact: true }),
  ).toBeVisible();
  const dashboardCookie = (await context.cookies()).find(
    (cookie) => cookie.name === 'leash-organization-session',
  );
  assert.ok(dashboardCookie && dashboardCookie.httpOnly && dashboardCookie.value !== org.api_key);
  assert.equal(
    (
      await globalThis.fetch(apiOrigin + '/v1/agent-requests', {
        headers: { authorization: 'Bearer ' + dashboardCookie.value },
      })
    ).status,
    200,
  );
  // A successful connection collapses the dashboard's key form.
  await p.getByText('Workspace connection', { exact: true }).click();
  await p.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect
    .poll(
      async () =>
        (
          await globalThis.fetch(apiOrigin + '/v1/agent-requests', {
            headers: { authorization: 'Bearer ' + dashboardCookie.value },
          })
        ).status,
    )
    .toBe(401);
  await p.goto(webOrigin + '/platform');
  await expect(p.getByRole('heading', { name: 'Your agents', exact: true })).toBeVisible();
  await p.locator('.desk-nav a[href="#workspaces"]').click();
  await p.getByLabel('New organization name').fill('Research organization browser test');
  await p.getByRole('button', { name: 'Create organization', exact: true }).click();
  await expect(
    p.getByRole('heading', { name: 'Research organization browser test is ready' }),
  ).toBeVisible();
  await expect(p.getByText('Reveal integration key', { exact: true })).toBeVisible();
  await p.getByRole('button', { name: 'Saved securely' }).click();
  await p.getByRole('button', { name: 'Rotate integration key' }).click();
  await p.getByRole('button', { name: 'Confirm rotation' }).click();
  await expect(
    p.getByRole('heading', { name: 'New integration key for Research organization browser test' }),
  ).toBeVisible();
  await p.getByRole('button', { name: 'Saved securely' }).click();
  await p.getByRole('button', { name: 'Open Research organization browser test' }).click();
  await expect(p.getByRole('heading', { name: 'Your events and tasks' })).toBeVisible();
  await p.goto(webOrigin + '/dashboard');
  await expect(
    p.getByText('No requests yet. Create your first request above.', { exact: true }),
  ).toBeVisible();
  await p.goto(webOrigin + '/platform');
  await p.getByRole('button', { name: 'Create research agent' }).click();
  await p.getByLabel('Research agent name').fill('Managed browser researcher');
  await p.getByRole('button', { name: 'Create managed agent' }).click();
  await expect(
    p.getByRole('heading', { name: 'Managed browser researcher', exact: true }),
  ).toBeVisible({ timeout: 20000 });
  // Both receiver apps, the dashboard and the owner share one loopback IP.
  // Let the real request window expire before the second product connects.
  await delay(Math.max(0, nextTrafficWindow - Date.now()));

  const researchEventResponse = await globalThis.fetch(apiOrigin + '/v1/platform/events', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + org.api_key, 'content-type': 'application/json' },
    body: JSON.stringify({
      ...eventInput,
      name: 'Public repository research',
      resource: 'github:Samarth208P/onleash',
      redirect_uri: researchOrigin + '/connect/callback',
      roles: [{ name: 'Researcher', permissions: ['research:run'], max_calls: 2 }],
    }),
  });
  assert.equal(researchEventResponse.status, 201);
  const researchEvent = await researchEventResponse.json();
  const researchServer = start([next, 'start', '-H', '127.0.0.1', '-p', '3294'], portal, {
    LEASH_API_URL: apiOrigin,
    LEASH_WEB_URL: webOrigin,
    LEASH_PORTAL_URL: researchOrigin,
    LEASH_ORGANIZATION_KEY: org.api_key,
    LEASH_EVENT_ID: researchEvent.id,
    LEASH_EVENT_ROLE: 'Researcher',
    LEASH_EVENT_RESOURCE: researchEvent.resource,
    LEASH_EVENT_ACTION: 'research:run',
  });
  await ready(researchOrigin + '/connect', researchServer);
  const researchPage = await context.newPage();
  await researchPage.goto(researchOrigin + '/connect');
  // The two loopback portal ports share cookies; discard the earlier read-only credential.
  if (await researchPage.getByRole('button', { name: 'Disconnect this browser' }).isVisible())
    await researchPage.getByRole('button', { name: 'Disconnect this browser' }).click();
  const researchPopupPromise = context.waitForEvent('page');
  await researchPage.getByRole('button', { name: 'Connect and run research', exact: true }).click();
  const researchPopup = await researchPopupPromise;
  await expect(researchPopup.getByRole('heading', { name: 'Review access' })).toBeVisible();
  await researchPopup
    .getByRole('combobox', { name: 'Agent', exact: true })
    .selectOption(
      await researchPopup
        .locator('option')
        .filter({ hasText: /^Managed browser researcher ·/ })
        .getAttribute('value'),
    )
    .catch(async () => {
      throw Error('Research consent: ' + (await researchPopup.locator('main').innerText()));
    });
  await researchPopup.getByRole('checkbox', { name: 'I approve exactly this access' }).check();
  await researchPopup.getByRole('button', { name: 'Approve and connect' }).click();
  await expect(
    researchPopup.getByRole('heading', { name: 'Your agent is connected.' }),
  ).toBeVisible();
  await researchPopup.getByRole('button', { name: 'Return to the event' }).click();
  await expect(researchPage.getByRole('heading', { name: 'Research queued' })).toBeVisible();
  await runPlatformJobOnce(
    sql,
    createPlatformRuntime({
      LEASH_RUNTIME_URL: runtimeOrigin,
      LEASH_RUNTIME_SECRET: runtimeSecret,
    }),
  );
  await expect(researchPage.getByRole('heading', { name: 'Research complete' })).toBeVisible({
    timeout: 30000,
  });
  await expect(researchPage.getByRole('link', { name: 'Inspect the source commit' })).toBeVisible();
  await researchPage.screenshot({ path: join(output, 'research-result.png'), fullPage: true });
  await researchPage.reload();
  await expect(researchPage.getByRole('heading', { name: 'Research complete' })).toBeVisible();
  const ownerCookie = (await context.cookies()).find(
    (cookie) => cookie.name === 'leash-platform-owner',
  );
  const secondAgentResponse = await globalThis.fetch(apiOrigin + '/v1/platform/agents/managed', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + ownerCookie.value,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({
      name: 'Second managed researcher',
      description: 'Connection isolation check',
    }),
  });
  assert.equal(secondAgentResponse.status, 201);
  const secondAgent = await secondAgentResponse.json();
  const secondPopupPromise = context.waitForEvent('page');
  await researchPage.getByRole('button', { name: 'Connect with onleash' }).click();
  const secondPopup = await secondPopupPromise;
  await expect(secondPopup.getByRole('heading', { name: 'Review access' })).toBeVisible();
  const agentSelector = secondPopup.getByRole('combobox', { name: 'Agent', exact: true });
  await expect(agentSelector).toBeVisible();
  await agentSelector.selectOption(secondAgent.id);
  await expect(agentSelector.locator('option:checked')).toContainText('Second managed researcher');
  await secondPopup.getByRole('checkbox', { name: 'I approve exactly this access' }).check();
  await secondPopup.getByRole('button', { name: 'Approve and connect' }).click();
  await expect(
    secondPopup.getByRole('heading', { name: 'Your agent is connected.' }),
  ).toBeVisible();
  await secondPopup.getByRole('button', { name: 'Return to the event' }).click();
  await expect(
    researchPage.getByRole('button', { name: 'Run repository research', exact: true }),
  ).toBeVisible();
  await expect(researchPage.getByRole('heading', { name: 'Research complete' })).toHaveCount(0);
  await researchPage.getByRole('button', { name: 'Run repository research', exact: true }).click();
  await expect(researchPage.getByRole('heading', { name: 'Research queued' })).toBeVisible();
  await runPlatformJobOnce(
    sql,
    createPlatformRuntime({
      LEASH_RUNTIME_URL: runtimeOrigin,
      LEASH_RUNTIME_SECRET: runtimeSecret,
    }),
  );
  await expect(researchPage.getByRole('heading', { name: 'Research complete' })).toBeVisible({
    timeout: 30000,
  });
  await p.getByRole('button', { name: 'Refresh', exact: true }).click();
  const researchConnection = p.locator('article').filter({
    has: p.getByRole('heading', {
      name: 'Second managed researcher / Public repository research',
      exact: true,
    }),
  });
  // Revoking asks for confirmation first.
  await researchConnection.getByText('Manage access', { exact: true }).click();
  await researchConnection.getByRole('button', { name: 'Revoke connection' }).click();
  await researchConnection.getByRole('button', { name: 'Confirm revocation' }).click();
  await researchPage.reload();
  await expect(researchPage.locator('main').getByRole('alert')).toContainText(
    'Research access was denied',
  );
  await expect(researchPage.getByRole('heading', { name: 'Research complete' })).toHaveCount(0);
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Owner mobile layout overflows',
  );
  await p.screenshot({ path: join(output, 'owner-mobile.png'), fullPage: true });
  await p.setViewportSize({ width: 1440, height: 1000 });
  await p.screenshot({ path: join(output, 'owner-desktop.png'), fullPage: true });
  api.kill();
  await new Promise((resolve) => api.once('exit', resolve));
  await p.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(p.locator('main').getByRole('alert').first()).toContainText('unavailable');
  globalThis.console.log(
    'Passed wallet sign-in, signed agent registration, consent popup, PKCE callback, resource enforcement, shared organization session, self-service organization and key rotation, managed runtime registration, live GitHub research job/result, revoked result denial, event creation, mobile layouts and API outage.',
  );
} finally {
  await browser?.close();
  if (runtime) await new Promise((resolve) => runtime.close(resolve));
  for (const child of processes.reverse()) {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      await exit;
    }
  }
  await sql?.end();
  if (created) await admin`DROP DATABASE ${admin(db)}`;
  await admin.end();
  await rm(dir, { recursive: true, force: true });
}
