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
  const ctx = await browser.newContext();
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
  await button('Add passkey').click();
  await expect(page.getByText('Passkey registered.')).toBeVisible({ timeout: 10000 });
  await button('Sign out').click();
  await button('Sign in with passkey').click();
  await section('Settings');
  await expect(page.getByText(account.address, { exact: false })).toBeVisible({ timeout: 10000 });
  await section('Home');
  await page.getByRole('button', { name: /Create a research agent/ }).click();
  const name = 'Local test ' + randomUUID().slice(0, 8);
  await page.getByLabel('Research agent name').fill(name);
  await button('Create managed agent').click();
  await expect(page.getByRole('heading', { name })).toBeVisible({ timeout: 15000 });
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
  await button('View profile and results').click();
  await page.getByText('Rotate signing key', { exact: true }).click();
  await button('Review key change').click();
  await button('Rotate and revoke connections').click();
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
  page.on('dialog', (dialog) => dialog.accept());
  await button('Pause agent').click();
  await expect(page.getByText('Paused across onleash connections.')).toBeVisible();
  await page.reload();
  await button('Resume agent').click();
  await expect(button('Pause agent')).toBeVisible();
  await button('Pause all agents').click();
  await expect(button('Resume agent')).toBeVisible();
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
  await expect(page.getByText('No saved passkeys.')).toBeVisible();
  await button('Sign out').click();
} finally {
  await browser.close();
}
