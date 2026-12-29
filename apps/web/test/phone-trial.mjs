// Local operator trial. Never collect addresses, QR data, challenge text or signatures.
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import process from 'node:process';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import next from 'next';
import { buildApp } from '../../api/dist/app.js';
import { connectDatabase, migrate } from '../../api/dist/database.js';
import { platformWorkflowOptions } from '../../api/dist/services/platform-runtime.js';
import { createRuntime } from '../../../packages/agent/dist/server.js';

const mode = process.argv[2];
if (process.argv.length > 3 || ![undefined, '--integration', '--integration-smoke'].includes(mode))
  throw Error('Unknown trial mode');
const integration = !!mode;

// Requires compiled API and web builds and a disposable TEST_DATABASE_URL.
// Keep the server available across sign-outs until timeout or operator stop.
const database = process.env.TEST_DATABASE_URL;
if (!database || !URL.canParse(database)) throw Error('Expected a local TEST_DATABASE_URL');
const url = new URL(database);
if (
  !['postgres:', 'postgresql:'].includes(url.protocol) ||
  url.hostname !== '127.0.0.1' ||
  url.search ||
  url.hash
)
  throw Error('Use disposable loopback PostgreSQL');
process.env.LEASH_API_URL = 'http://127.0.0.1:3292';
process.env.LEASH_WEB_URL = integration ? 'http://127.0.0.1:3290' : 'http://localhost:3290';
process.env.ONLEASH_ACTIONS_ENABLED = 'false';
const hostname = '127.0.0.1';
const web = next({
  dev: false,
  dir: fileURLToPath(new URL('../', import.meta.url)),
  hostname,
  port: 3290,
});
const server = createServer(web.getRequestHandler());
const schema = (integration ? 'integration_' : 'phone_') + randomUUID().replaceAll('-', '');
const admin = connectDatabase(url.href);
const sql = connectDatabase(url.href, schema);
const origin = 'http://127.0.0.1:3293';
const secret = randomBytes(32).toString('hex');
const runtime = integration
  ? createRuntime({ origin, secret, seed: randomBytes(32).toString('hex') })
  : undefined;
const app = buildApp({
  sql,
  workflows: runtime
    ? platformWorkflowOptions({ LEASH_RUNTIME_URL: origin, LEASH_RUNTIME_SECRET: secret })
    : undefined,
  publicUrl: process.env.LEASH_API_URL,
  signingKey: generateKeyPairSync('ed25519')
    .privateKey.export({ format: 'pem', type: 'pkcs8' })
    .toString(),
  setupSecret: randomBytes(32).toString('hex'),
});
let original, browser;
let done = false;
let created = false;
const report = async (event) => {
  const accounts = await sql`SELECT id FROM platform_accounts`;
  if (!original && accounts.length === 1) original = accounts[0].id;
  const [counts] = await sql`SELECT
    (SELECT count(*)::int FROM platform_sessions WHERE login_method='wallet') AS sessions,
    (SELECT count(*)::int FROM platform_identities WHERE provider='wallet') AS wallets,
    (SELECT count(*)::int FROM platform_challenges WHERE purpose='login' AND consumed_at IS NOT NULL) AS consumed`;
  const same = accounts.length === 1 && original === accounts[0].id;
  process.stdout.write(
    JSON.stringify({ event, accounts: accounts.length, same, ...counts }) + '\n',
  );
};
app.addHook('onResponse', async (req, reply) => {
  const route = req.routeOptions.url;
  if (
    [
      '/v1/platform/auth/challenge',
      '/v1/platform/auth/verify',
      '/v1/platform/auth/logout',
    ].includes(route)
  )
    await report(route.split('/').at(-1) + ' ' + reply.statusCode);
});
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    done = true;
  });
try {
  if (runtime)
    await new Promise((resolve, reject) =>
      runtime.once('error', reject).listen(3293, hostname, resolve),
    );
  await admin`CREATE SCHEMA ${admin(schema)}`;
  created = true;
  await migrate(sql);
  await web.prepare();
  await app.listen({ host: hostname, port: 3292 });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(3290, hostname, resolve),
  );
  await report('started');
  if (integration) {
    const { chromium, expect } = await import('@playwright/test');
    const { signInTestOwner, temporaryOwner } = await import('./owner-wallet.mjs');
    const smoke = mode === '--integration-smoke';
    browser = await chromium.launch({ headless: smoke, handleSIGINT: false, handleSIGTERM: false });
    browser.on('disconnected', () => {
      done = true;
    });
    const bootstrap = await browser.newContext({ reducedMotion: 'reduce' });
    await signInTestOwner(
      bootstrap,
      await bootstrap.newPage(),
      process.env.LEASH_WEB_URL,
      temporaryOwner(),
    );
    // Retire the injected test signer before handing the browser to the tester.
    const context = await browser.newContext({ storageState: await bootstrap.storageState() });
    context.on('page', (tab) =>
      tab.on('close', () => {
        if (!context.pages().length) done = true;
      }),
    );
    const page = await context.newPage();
    await bootstrap.close();
    await page.goto(process.env.LEASH_WEB_URL + '/platform');
    await page.getByRole('button', { name: 'Create research agent' }).click();
    await page.getByLabel('Research agent name').fill('Trial researcher');
    await page.getByRole('button', { name: 'Create managed agent' }).click();
    await expect(page.getByRole('heading', { name: 'Trial researcher', exact: true })).toBeVisible({
      timeout: 20000,
    });
    process.stdout.write(
      smoke
        ? 'Trial setup passed.\n'
        : 'Trial ready. Use this browser for the quickstart. Close it to stop.\n',
    );
    if (smoke) done = true;
  }
  const deadline = Date.now() + (integration ? 50 : 20) * 60 * 1000;
  const stopFile = process.env.ONLEASH_TRIAL_STOP_FILE;
  while (!done && Date.now() < deadline && !(stopFile && existsSync(stopFile))) await wait(1000);
  if (integration) {
    const [result] = await sql`SELECT count(*)::int AS verified_connections
      FROM platform_connections c
      WHERE c.revoked_at IS NOT NULL AND EXISTS (
        SELECT 1 FROM platform_decisions a JOIN platform_decisions d
          ON d.connection_id=a.connection_id AND d.resource=a.resource AND d.action=a.action
        WHERE a.connection_id=c.id AND a.action='tasks:read' AND a.allowed
          AND a.created_at < c.revoked_at AND d.created_at >= c.revoked_at
          AND NOT d.allowed AND d.reason='inactive'
      )`;
    process.stdout.write(JSON.stringify(result) + '\n');
  }
  await report('stopped');
} catch (error) {
  // The web server can handle uncaught exceptions without setting a failure status.
  process.exitCode = 1;
  process.stderr.write(
    error?.code === 'EADDRINUSE'
      ? 'Trial port already in use. Check ports 3290, 3292 and 3293.\n'
      : 'Trial failed. Check the builds, browser installation and disposable PostgreSQL service.\n',
  );
} finally {
  await browser?.close().catch(() => {});
  runtime?.close();
  runtime?.closeAllConnections();
  server.close();
  server.closeAllConnections();
  app.server.closeAllConnections();
  await Promise.allSettled([app.close(), web.close()]);
  await sql.end();
  try {
    if (created) await admin`DROP SCHEMA ${admin(schema)} CASCADE`;
  } catch {
    process.exitCode = 1;
    process.stderr.write('Trial schema cleanup failed. Inspect the disposable database.\n');
  } finally {
    await admin.end();
  }
}
