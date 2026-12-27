/* global fetch, document, window */
import { checkDemo } from './check-demo.mjs';
import { chromium, expect } from '@playwright/test';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { randomUUID } from 'node:crypto';

// Only use disposable identities on the loopback Docker stack.
const origin = 'http://localhost:3000';
const account = privateKeyToAccount(generatePrivateKey());
async function post(path, body) {
  const response = await fetch('http://127.0.0.1:3002/v1/platform/auth/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw Error('Local authentication failed: ' + response.status);
  return response.json();
}
const challenge = await post('challenge', { address: account.address });
const { token } = await post('verify', {
  challenge_id: challenge.challenge_id,
  signature: await account.signMessage({ message: challenge.message }),
});
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ colorScheme: 'dark' });
  await checkDemo(ctx, origin);
  await ctx.addCookies([
    {
      name: 'leash-platform-owner',
      value: token,
      domain: 'localhost',
      path: '/platform',
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  const client = await ctx.newCDPSession(page);
  await client.send('WebAuthn.enable');
  await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.goto(origin + '/platform');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const section = (name) =>
    page
      .getByRole('navigation', { name: 'Owner workspace' })
      .getByRole('link', { name, exact: true })
      .click();
  await section('Settings');
  await expect(page.getByRole('combobox', { name: 'Workspace theme' })).toHaveValue('system');
  await expect(page.locator('.desk-body')).toHaveCSS('background-color', 'rgb(16, 31, 48)');
  await button('Add passkey').click();
  await expect(page.getByText('Passkey registered.')).toBeVisible({ timeout: 10000 });
  await button('Sign out').click();
  await button('Use passkey').click();
  await section('Settings');
  await expect(page.getByText(account.address, { exact: false })).toBeVisible({ timeout: 10000 });
  await section('Home');
  await page.getByRole('button', { name: /Create research agent/ }).click();
  const name = 'Local test ' + randomUUID().slice(0, 8);
  await page.getByLabel('Research agent name').fill(name);
  await button('Create managed agent').click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible({ timeout: 15000 });
  const session = (await ctx.cookies(origin + '/platform')).find(
    (c) => c.name === 'leash-platform-owner',
  );
  const base = 'http://127.0.0.1:3002/v1/platform/agents';
  const headers = { authorization: 'Bearer ' + session.value, 'content-type': 'application/json' };
  const { items } = await (await fetch(base, { headers })).json();
  const agent = items.find((item) => item.name === name);
  const path = base + '/' + agent.id;
  const profile = async () => (await fetch(path, { headers })).json();
  const before = await profile();
  await button('View profile').click();
  await page.getByText('Rotate signing key', { exact: true }).click();
  await button('Review key change').click();
  await button('Rotate key').click();
  await expect(page.getByText('Key rotated. Reconnect apps to restore access.')).toBeVisible({
    timeout: 25000,
  });
  await page.getByText('Access history', { exact: true }).click();
  await expect(page.getByText('key rotated', { exact: true })).toBeVisible();
  const after = await profile();
  expect(after.fingerprint).not.toBe(before.fingerprint);
  expect(after.keys).toHaveLength(2);
  expect((await (await fetch(path + '/audit', { headers })).json()).items[0].event).toBe(
    'key_rotated',
  );
  await page.reload();
  const menu = page.locator('summary[aria-label="Actions for ' + name + '"]');
  await menu.click();
  await button('Pause agent').click();
  await expect(button('Undo')).toBeVisible();
  await button('Undo').click();
  await expect(button('Pause agent')).toBeVisible();
  await button('Disable agent').click();
  await expect(page.getByText(/Permanently disables/)).toBeVisible();
  await button('Cancel').click();
  await expect(button('Confirm disable')).toHaveCount(0);
  await button('Pause all agents').click();
  await expect(page.getByText('Paused', { exact: true })).toBeVisible();
  if (!(await button('Resume agent').isVisible())) await menu.click();
  await button('Resume agent').click();
  await expect(button('Pause agent')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  for (const view of ['Agents', 'Approvals', 'Activity', 'Settings']) {
    await section(view);
    await expect(page.getByRole('heading', { name: view, exact: true, level: 1 })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  }
  await button('Manage passkeys').click();
  await button('Remove passkey').click();
  await button('Confirm removal').click();
  await expect(page.getByText('No saved passkeys.')).toBeVisible();
  await button('Sign out').click();

  // Exercise consent as a separate owner with an isolated permission history.
  const recipient = privateKeyToAccount(generatePrivateKey());
  const proof = await post('challenge', { address: recipient.address });
  const grant = await post('verify', {
    challenge_id: proof.challenge_id,
    signature: await recipient.signMessage({ message: proof.message }),
  });
  await ctx.addCookies([
    {
      name: 'leash-platform-owner',
      value: grant.token,
      domain: 'localhost',
      path: '/platform',
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
  async function setup(path, body, auth = grant.token) {
    const response = await fetch('http://127.0.0.1:3002/v1/platform/' + path, {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': randomUUID(), authorization: 'Bearer ' + auth },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error(path + ' returned ' + response.status);
    return response.json();
  }
  await setup('agents/managed', { name: 'Scope tester' });
  const org = await setup('organizations', { name: 'Local review ' + randomUUID().slice(0, 8) });
  const event = await setup(
    'events',
    {
      name: 'Scope review',
      description: 'Local permission review and revocation.',
      kind: 'hackathon',
      resource: 'hackathon:review',
      redirect_uri: 'http://localhost:3291/connect/callback',
      expires_at: new Date(Date.now() + 86400000).toISOString(),
      roles: [
        { name: 'Researcher', permissions: ['tasks:read'], max_calls: 10 },
        { name: 'Reviewer', permissions: ['tasks:read'], max_calls: 8 },
      ],
    },
    org.api_key,
  );
  const invite = await setup(
    'connect-sessions',
    {
      event_id: event.id,
      role: 'Researcher',
      redirect_uri: 'http://localhost:3291/connect/callback',
      state: randomUUID(),
      code_challenge: 'a'.repeat(43),
      code_challenge_method: 'S256',
    },
    org.api_key,
  );
  await page.goto(origin + invite.connect_path);
  await expect(page.getByText('Private link', { exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Role' })).toBeDisabled();
  await expect(
    page.getByRole('checkbox', { name: 'I approve exactly this access' }),
  ).not.toBeChecked();
  await page.goto(origin + '/platform/connect?event=' + event.id);
  const approval = page.getByRole('checkbox', { name: 'I approve exactly this access' });
  const approve = button('Approve and connect');
  await expect(approve).toBeDisabled();
  await expect(page.getByText('Event link', { exact: true })).toBeVisible();
  await expect(page.getByText('tasks:read', { exact: true })).toBeVisible();
  await approval.check();
  await expect(approve).toBeEnabled();
  await page.getByRole('combobox', { name: 'Role' }).selectOption('Reviewer');
  await expect(approval).not.toBeChecked();
  await expect(page.getByLabel('Call limit')).toHaveValue('8');
  await approval.check();
  await page.getByLabel('Call limit').fill('7');
  await expect(approval).not.toBeChecked();
  await expect(approve).toBeDisabled();
  await expect(page.getByText('Unsaved scope changes')).toBeVisible();
  // The standalone invitation has no workspace theme selector and keeps its light palette.
  await expect(page.getByRole('combobox', { name: 'Workspace theme' })).toHaveCount(0);
  await expect(page.locator('.invite-card')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  const agentField = page.getByRole('combobox', { name: 'Agent', exact: true });
  await expect(agentField).toHaveCSS('color', 'rgb(8, 8, 8)');
  await expect(agentField).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await approval.check();
  await approve.click();
  await page.getByRole('link', { name: 'Manage connection' }).click();
  await page.getByText('Manage access', { exact: true }).click();
  await page.getByText('Call limit', { exact: true }).click();
  await expect(button('Lower limit')).toBeDisabled();
  await page.getByLabel('Total calls').fill('4');
  await expect(page.getByText('Unsaved scope changes')).toBeVisible();
  await button('Lower limit').click();
  await expect(page.getByText(/0 of 4 authorized calls/)).toBeVisible();
  await button('Revoke connection').click();
  await button('Cancel').click();
  await expect(button('Revoke connection')).toBeVisible();
  await button('Revoke connection').click();
  await button('Confirm revocation').click();
  await expect(page.getByText('Revoked', { exact: true })).toBeVisible();
  await button('Sign out').click();
} finally {
  await browser.close();
}
