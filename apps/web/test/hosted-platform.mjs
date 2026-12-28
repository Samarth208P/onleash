/* global document, innerWidth */
import assert from 'node:assert/strict';
import process from 'node:process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { mkdir } from 'node:fs/promises';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { chromium, expect as baseExpect } from '@playwright/test';
assert.equal(
  process.env.LEASH_HOSTED_SMOKE,
  '1',
  'Explicitly enable this test: it creates a labeled hosted test agent and revokes its connection.',
);
const webOrigin = 'https://onleash-pearl.vercel.app';
const portalOrigin = 'https://onleash-portal.vercel.app';
const research = process.env.LEASH_HOSTED_RESEARCH_SMOKE === '1';
const agentName = research ? 'Hosted managed research smoke' : 'Hosted smoke agent';
const expect = baseExpect.configure({ timeout: 30000 });
let browser, page;
try {
  browser = await chromium.launch(
    process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
  );
  const context = await browser.newContext({ reducedMotion: 'reduce' }),
    p = await context.newPage(),
    operator = privateKeyToAccount(generatePrivateKey());
  context.setDefaultTimeout(30000);
  page = p;
  await context.exposeFunction('signOwnerMessage', async (raw) =>
    operator.signMessage({ message: { raw } }),
  );
  await context.addInitScript((address) => {
    globalThis.ethereum = {
      isMetaMask: true,
      on() {},
      removeListener() {},
      request: async ({ method, params }) => {
        if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [address];
        if (method === 'eth_chainId') return '0xaa36a7';
        if (method === 'personal_sign') return globalThis.signOwnerMessage(params[0]);
        if (method === 'wallet_requestPermissions' || method === 'wallet_getPermissions') return [];
        throw Error('Unsupported test wallet method');
      },
    };
  }, operator.address);
  await p.goto(webOrigin + '/platform');
  globalThis.console.log('Loaded hosted platform');
  await expect(p.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  await p.getByText('Already use a wallet?', { exact: true }).click();
  if (!(await p.getByRole('button', { name: 'Sign in', exact: true }).isVisible())) {
    await p.getByRole('button', { name: 'Connect wallet', exact: true }).click();
    await p.getByRole('button', { name: 'Browser Wallet', exact: false }).click();
  }
  await p.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(p.getByRole('heading', { name: 'Your agents', exact: true })).toBeVisible();
  globalThis.console.log('Signed in through hosted API');
  if (research) {
    await p.getByRole('button', { name: 'Create research agent' }).click();
    await p.getByLabel('Research agent name').fill(agentName);
    await p.getByRole('button', { name: 'Create managed agent' }).click();
  } else {
    await p.locator('.desk-nav a[href="#agents"]').click();
    await p.getByText('Register agent', { exact: true }).click();
    const keys = generateKeyPairSync('ed25519');
    await p.getByLabel('Agent name', { exact: true }).fill(agentName);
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
  }
  await expect(p.getByRole('heading', { name: agentName, exact: true })).toBeVisible();
  globalThis.console.log('Registered signed test agent');
  const receiver = await context.newPage();
  await receiver.goto(portalOrigin + '/connect');
  const popupPromise = context.waitForEvent('page');
  await receiver
    .getByRole('button', {
      name: research ? 'Connect and run research' : 'Connect with onleash',
      exact: true,
    })
    .click();
  const popup = await popupPromise;
  await expect(popup.getByRole('heading', { name: 'Review access' })).toBeVisible();
  globalThis.console.log('Opened hosted consent popup');
  await expect(popup.getByText('Leash hosted demo', { exact: true }).last()).toBeVisible();
  await expect(
    popup.getByText(research ? 'research:run' : 'tasks:read', { exact: true }),
  ).toBeVisible();
  await popup.getByRole('checkbox', { name: 'I approve exactly this access' }).check();
  await popup.getByRole('button', { name: 'Approve and connect' }).click();
  await expect(popup.getByRole('heading', { name: 'Your agent is connected.' })).toBeVisible();
  globalThis.console.log('Approved scoped connection');
  await popup.getByRole('button', { name: 'Return to the event' }).click();
  if (research) {
    await expect(receiver.getByRole('heading', { name: 'Research complete' })).toBeVisible({
      timeout: 120000,
    });
    await expect(receiver.getByRole('link', { name: 'Inspect the source commit' })).toBeVisible();
    await mkdir('artifacts/platform', { recursive: true });
    await receiver.screenshot({
      path: 'artifacts/platform/hosted-research-result.png',
      fullPage: true,
    });
    await receiver.setViewportSize({ width: 390, height: 844 });
    assert.ok(await receiver.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await receiver.screenshot({
      path: 'artifacts/platform/hosted-research-mobile.png',
      fullPage: true,
    });
    await receiver.reload();
    await expect(receiver.getByRole('heading', { name: 'Research complete' })).toBeVisible();
    globalThis.console.log('Completed and source-verified hosted public repository research');
  } else {
    await expect(
      receiver.getByRole('button', { name: 'Read protected event resource' }),
    ).toBeVisible();
    await receiver.getByRole('button', { name: 'Read protected event resource' }).click();
    await expect(receiver.getByRole('status')).toContainText('your agent is authorized');
  }
  await p.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(p.getByText('1 of 20 authorized calls', { exact: false })).toBeVisible();
  // Revoking asks for confirmation first.
  await p.getByText('Manage access', { exact: true }).click();
  await p.getByRole('button', { name: 'Revoke connection' }).click();
  await p.getByRole('button', { name: 'Confirm revocation' }).click();
  await expect(p.getByText('Revoked', { exact: true })).toBeVisible();
  if (research) {
    await receiver.reload();
    await expect(receiver.locator('main').getByRole('alert')).toContainText(
      'Research access was denied',
    );
    await expect(receiver.getByRole('heading', { name: 'Research complete' })).toHaveCount(0);
    await receiver.getByRole('button', { name: 'Run repository research', exact: true }).click();
    await expect(receiver.locator('main').getByRole('alert')).toContainText(
      'Research access was denied',
    );
  } else {
    await receiver.getByRole('button', { name: 'Read protected event resource' }).click();
    await expect(receiver.getByRole('status')).toContainText('Access denied: inactive');
  }
  await p.getByRole('button', { name: 'Refresh', exact: true }).click();
  if (!research) await p.locator('.desk-nav a[href="#activity"]').click();
  if (!research) await expect(p.getByText('Denied: tasks:read', { exact: true })).toBeVisible();

  await p.locator('.desk-nav a[href="#agents"]').click();
  const card = p
    .locator('article')
    .filter({ has: p.getByRole('heading', { name: agentName, exact: true }) });
  await card.locator('summary[aria-label]').click();
  await card.getByRole('button', { name: 'Disable agent' }).click();
  await card.getByRole('button', { name: 'Confirm disable' }).click();
  await expect(card.getByText('Disabled', { exact: true })).toBeVisible();
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await mkdir('artifacts/platform', { recursive: true });
  await p.screenshot({ path: 'artifacts/platform/hosted-owner-mobile.png', fullPage: true });
  await p.getByRole('button', { name: 'Sign out', exact: true }).click();
  globalThis.console.log(
    research
      ? 'Passed hosted managed registration, explicit connect-and-run, actual GitHub research worker, protected result, revoked result/read denial, disabled-agent cleanup and mobile layout.'
      : 'Passed hosted wallet signatures, registration, cross-site consent popup, PKCE exchange, authorization, usage, revocation, disabled-agent cleanup and mobile layout.',
  );
} catch (error) {
  await mkdir('artifacts/platform', { recursive: true });
  await page?.screenshot({ path: 'artifacts/platform/hosted-failure.png', fullPage: true });
  throw error;
} finally {
  await browser?.close();
}
