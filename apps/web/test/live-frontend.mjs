/* global document, innerWidth */
import process from 'node:process';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomUUID, randomBytes } from 'node:crypto';
import { writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { chromium, expect } from '@playwright/test';
import { connectDatabase, createOrganization, migrate } from '../../api/dist/database.js';
const url = new URL(process.env.TEST_DATABASE_URL ?? '');
assert.ok(
  ['localhost', '127.0.0.1'].includes(url.hostname),
  'Use a local disposable test database server',
);
const admin = connectDatabase(url.href),
  db = 'scout_' + randomUUID().replaceAll('-', ''),
  dir = await mkdtemp(join(tmpdir(), 'scout-web-'));
let sql,
  browser,
  created = false;
const processes = [];
const web = fileURLToPath(new URL('../', import.meta.url)),
  apiOrigin = 'http://127.0.0.1:3192',
  origin = 'http://127.0.0.1:3190';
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
    await delay(150);
  }
  throw Error('Server did not start');
}
try {
  await admin`CREATE DATABASE ${admin(db)}`;
  created = true;
  url.pathname = '/' + db;
  sql = connectDatabase(url.href);
  await migrate(sql);
  const org = await createOrganization(sql, 'Frontend integration test');
  const pem = join(dir, 'sign.pem');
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
    PORT: '3192',
    LEASH_ENS_ISSUER_ADDRESS: '0x1000000000000000000000000000000000000001',
    LEASH_ENS_WRITER_ADDRESS: '0x1000000000000000000000000000000000000002',
    LEASH_RECEIPT_ADDRESS: '0x1000000000000000000000000000000000000003',
  });
  await ready(apiOrigin + '/ready', api);
  const server = start(
    [
      createRequire(import.meta.url).resolve('next/dist/bin/next'),
      'start',
      '-H',
      '127.0.0.1',
      '-p',
      '3190',
    ],
    web,
    {
      LEASH_API_URL: apiOrigin,
      LEASH_WEB_URL: origin,
      GITHUB_APP_SLUG: 'local-browser-fixture',
      GITHUB_APP_CLIENT_ID: 'local-browser-client',
      GITHUB_APP_CLIENT_SECRET: 'local-browser-secret',
      LEASH_GITHUB_STATE_SECRET: 'local-browser-state-secret-at-least-32-bytes',
    },
  );
  await ready(origin, server);
  browser = await chromium.launch(
    process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {},
  );
  const p = await browser.newPage({ reducedMotion: 'reduce' });
  await p.goto(origin);
  await p.getByRole('link', { name: 'Create a request', exact: false }).first().click();
  await p.getByText('Workspace connection', { exact: true }).click();
  await p.getByLabel('Organization key').fill(org.api_key);
  await p.getByRole('button', { name: 'Connect workspace' }).click();
  await expect(p.locator('.bubble')).toContainText('Workspace connected');
  await p.getByLabel('Dismiss notification').click();
  await p.getByLabel('Request name').fill('Scout research');
  await p.getByLabel('GitHub repository').fill('onleash/research');
  await p.getByLabel('Deadline').fill(new Date(Date.now() + 86400000).toISOString().slice(0, 16));
  await p.getByRole('button', { name: 'Create setup invitation' }).click();
  await expect(p.getByRole('heading', { name: 'Your invitation is ready.' })).toBeVisible();
  const setup = await p.getByLabel('Private setup link').inputValue();
  await p.getByRole('link', { name: 'View request' }).click();
  await expect(p.getByRole('heading', { name: 'Scout research' })).toBeVisible();
  await p.getByRole('link', { name: 'Open evidence report' }).click();
  await p.getByRole('button', { name: 'Download result' }).click();
  await expect(p.locator('.bubble')).toContainText('has not been issued');
  const operator = privateKeyToAccount(generatePrivateKey());
  const endpoint = apiOrigin + new URL(setup).pathname;
  const view = await (await globalThis.fetch(endpoint)).json();
  const signature = await operator.signMessage({ message: view.consent_statement });
  const consent = await globalThis.fetch(endpoint + '/consent', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      statement: view.consent_statement,
      signature,
      operator: operator.address,
    }),
  });
  assert.equal(consent.status, 200);
  // Inspect the outgoing OAuth navigation only. No provider callback or successful
  // GitHub verification is simulated by this browser regression.
  await p.route('https://github.com/login/oauth/authorize?**', (route) => route.abort());
  await p.goto(setup);
  await expect(p.getByRole('button', { name: 'Authorize existing installation' })).toBeEnabled();
  const authorization = p.waitForRequest((request) =>
    request.url().startsWith('https://github.com/login/oauth/authorize?'),
  );
  await p.getByRole('button', { name: 'Authorize existing installation' }).click();
  const oauthUrl = new URL((await authorization).url());
  assert.equal(oauthUrl.searchParams.get('redirect_uri'), origin + '/github/callback');
  assert.equal(oauthUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.match(oauthUrl.searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
  const pendingGithub = (await p.context().cookies(origin + '/github/callback')).find((cookie) =>
    cookie.name.startsWith('leash_gh_'),
  );
  assert.equal(pendingGithub?.httpOnly, true);
  assert.equal(pendingGithub?.path, '/github/callback');
  // Isolate the wallet UI from external provisioning. The API issues and verifies real typed signatures.
  await sql`INSERT INTO agents(request_id,record) VALUES (${view.request_id},${sql.json({
    id: 'browser-agent',
    mode: 'provisioned',
    wallets: [],
    endpoint: 'https://example.invalid/agent',
    governed_account: {
      chain_id: 11155111,
      address: '0x1000000000000000000000000000000000000004',
      operator: operator.address,
      executor: '0x1000000000000000000000000000000000000005',
      broadcaster: '0x1000000000000000000000000000000000000006',
      recovery: '0x1000000000000000000000000000000000000007',
    },
  })})`;
  // A completed initial run may need chain approvals. Returning participants must
  // still be able to reconnect. These fixture states do not claim chain evidence.
  const initialRun = randomUUID();
  await sql`INSERT INTO check_runs(id,request_id,checks,idempotency_key,input_hash,state,completed_at)
    VALUES (${initialRun},${view.request_id},${sql.json(view.checks)},'browser-initial','browser-fixture','completed',now())`;
  await sql`UPDATE agent_requests SET state='action_required',latest_run_id=${initialRun} WHERE id=${view.request_id}`;
  await p.exposeFunction('signTestTypedData', async (raw) =>
    operator.signTypedData(JSON.parse(raw)),
  );
  await p.addInitScript((address) => {
    globalThis.ethereum = {
      isMetaMask: true,
      on() {},
      removeListener() {},
      request: async ({ method, params }) => {
        if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [address];
        if (method === 'eth_chainId') return '0xaa36a7';
        if (method === 'eth_signTypedData_v4') return globalThis.signTestTypedData(params[1]);
        if (method === 'wallet_requestPermissions' || method === 'wallet_getPermissions') return [];
        throw Error('Unsupported test wallet request ' + method);
      },
    };
  }, operator.address);
  await p.goto(setup);
  await expect(p.getByRole('heading', { name: 'Review your setup request.' })).toBeVisible();
  await expect(p.getByText('onleash/research', { exact: true }).first()).toBeVisible();
  await expect(p.getByText('This request needs attention.', { exact: false })).toBeVisible();
  const connect = p.getByRole('button', { name: 'Connect a wallet' });
  if (await connect.isVisible()) {
    await expect(connect).toBeEnabled();
    await connect.click();
    await p.getByRole('button', { name: 'Browser Wallet', exact: false }).click();
  }
  for (const title of ['Publish agent identity', 'Approve account permissions']) {
    const card = p.locator('section.card').filter({ has: p.getByRole('heading', { name: title }) });
    await card.getByRole('button', { name: 'Review details' }).click();
    await card.getByRole('button', { name: 'Sign this approval' }).click();
    await expect(card.getByRole('status')).toHaveText('Signature recorded.');
    if (title === 'Publish agent identity') {
      await p.getByRole('button', { name: 'Disconnect', exact: true }).click();
      await p.getByRole('button', { name: 'Reload progress' }).click();
      await expect(connect).toBeEnabled();
      await connect.click();
      await p.getByRole('button', { name: 'Browser Wallet', exact: false }).click();
    }
  }
  await p.goto(origin + '/dashboard/requests/' + view.request_id);
  await p.getByRole('button', { name: 'Refresh all requested checks' }).click();
  await expect(p.locator('.bubble')).toContainText('A new observation run was queued.');
  const refreshed =
    await sql`SELECT checks FROM check_runs WHERE request_id=${view.request_id} AND state='queued'`;
  assert.equal(refreshed.length, 1);
  assert.deepEqual([...refreshed[0].checks].sort(), [...view.checks].sort());
  await p.goto(origin + '/dashboard');
  await expect(p.getByText('Scout research')).toBeVisible();
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.getByRole('combobox').selectOption('completed');
  await expect(p.getByText('No requests match your filters.')).toBeVisible();
  // The production receiver expects preprovisioned tables. Only this disposable database is used.
  await sql`CREATE SCHEMA portal`;
  await sql`CREATE TABLE portal.deliveries(delivery_id uuid PRIMARY KEY,request_id uuid NOT NULL,received_at timestamptz NOT NULL DEFAULT now())`;
  await sql`CREATE TABLE portal.unlocks(request_id uuid PRIMARY KEY,run_id uuid NOT NULL,unlocked boolean NOT NULL,status text NOT NULL,message text NOT NULL,reference text,ens text,issued_at timestamptz NOT NULL,decided_at timestamptz NOT NULL DEFAULT now())`;
  const portalDir = fileURLToPath(new URL('../../sample-portal/', import.meta.url));
  const portal = start(
    [
      createRequire(import.meta.url).resolve('next/dist/bin/next'),
      'start',
      '-H',
      '127.0.0.1',
      '-p',
      '3191',
    ],
    portalDir,
    {
      LEASH_API_URL: apiOrigin,
      LEASH_SEPOLIA_RPC_URL: '',
      LEASH_ORGANIZATION_ID: org.organization_id,
      LEASH_ORGANIZATION_KEY: org.api_key,
      PORTAL_DATABASE_URL: url.href,
      PORTAL_DATABASE_SCHEMA: 'portal',
    },
  );
  await ready('http://127.0.0.1:3191', portal);
  const receiver = await browser.newPage();
  await receiver.goto('http://127.0.0.1:3191/challenge/not-a-request');
  await expect(receiver.getByRole('heading', { name: 'Locked.', exact: true })).toBeVisible();
  await expect(receiver.locator('main').getByRole('status')).toContainText(
    'does not name an onleash request',
  );
  await receiver.goto('http://127.0.0.1:3191/challenge/' + view.request_id);
  await expect(receiver.getByRole('heading', { name: 'Locked.', exact: true })).toBeVisible();
  await expect(receiver.locator('main').getByRole('status')).toContainText(
    'No verified onleash result',
  );
  // A historical fixture decision must not unlock after a newer run has superseded it.
  await sql`INSERT INTO portal.unlocks(request_id,run_id,unlocked,status,message,reference,issued_at)
    VALUES(${view.request_id},${initialRun},true,'eligible','Historical test decision','Scout research',now())`;
  await receiver.reload();
  await expect(receiver.getByRole('heading', { name: 'Locked.', exact: true })).toBeVisible();
  await expect(receiver.getByText('Qualification changed.', { exact: false })).toBeVisible();
  await expect(receiver.getByRole('heading', { name: 'Your agent qualified' })).toHaveCount(0);
  const artifacts = fileURLToPath(new URL('../../../artifacts/platform/', import.meta.url));
  await mkdir(artifacts, { recursive: true });
  await receiver.screenshot({ path: join(artifacts, 'qualification-locked.png'), fullPage: true });
  await receiver.goto('http://127.0.0.1:3191');
  await receiver.getByLabel('ENS name').fill('unissued.onleash.eth');
  await receiver.getByRole('button', { name: 'Look up agent' }).click();
  await expect(receiver.getByRole('status')).toContainText('not configured');
  await receiver.getByLabel('Expected organization ID').fill(org.organization_id);
  await receiver.getByLabel('Expected request ID').fill(view.request_id);
  await receiver.getByLabel('Signed envelope').fill('{}');
  await receiver.getByRole('button', { name: 'Verify signed result' }).click();
  await expect(receiver.locator('main').getByRole('alert')).toContainText(
    'Could not verify the report',
  );
  await receiver.close();
  api.kill();
  await new Promise((r) => api.once('exit', r));
  await p.getByRole('button', { name: 'Reload' }).click();
  await expect(p.locator('.bubble')).toContainText('Could not reach');
  await expect(p.getByRole('link', { name: 'New request' })).toBeVisible();
  globalThis.console.log(
    'Passed organizer workflow, outgoing GitHub PKCE navigation, wallet reentry, separate approval signatures, refresh-all scope, invalid/empty/superseded challenge denial, receiver failure states, mobile filters, and API outage handling.',
  );
} finally {
  await browser?.close();
  for (const child of processes.reverse()) {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = new Promise((r) => child.once('exit', r));
      child.kill();
      await exit;
    }
  }
  await sql?.end();
  if (created) await admin`DROP DATABASE ${admin(db)}`;
  await admin.end();
  await rm(dir, { recursive: true, force: true });
}
