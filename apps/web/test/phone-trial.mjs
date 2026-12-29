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
process.env.LEASH_WEB_URL = 'http://localhost:3290';
process.env.ONLEASH_ACTIONS_ENABLED = 'false';
const hostname = '127.0.0.1';
const web = next({
  dev: false,
  dir: fileURLToPath(new URL('../', import.meta.url)),
  hostname,
  port: 3290,
});
const server = createServer(web.getRequestHandler());
const schema = 'phone_' + randomUUID().replaceAll('-', '');
const admin = connectDatabase(url.href);
const sql = connectDatabase(url.href, schema);
const app = buildApp({
  sql,
  publicUrl: process.env.LEASH_API_URL,
  signingKey: generateKeyPairSync('ed25519')
    .privateKey.export({ format: 'pem', type: 'pkcs8' })
    .toString(),
  setupSecret: randomBytes(32).toString('hex'),
});
let original;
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
  await admin`CREATE SCHEMA ${admin(schema)}`;
  created = true;
  await migrate(sql);
  await web.prepare();
  await app.listen({ host: hostname, port: 3292 });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(3290, hostname, resolve),
  );
  await report('started');
  const deadline = Date.now() + 20 * 60 * 1000;
  const stopFile = process.env.ONLEASH_TRIAL_STOP_FILE;
  while (!done && Date.now() < deadline && !(stopFile && existsSync(stopFile))) await wait(1000);
  await report('stopped');
} finally {
  server.close();
  server.closeAllConnections();
  app.server.closeAllConnections();
  await Promise.allSettled([app.close(), web.close()]);
  await sql.end();
  try {
    if (created) await admin`DROP SCHEMA ${admin(schema)} CASCADE`;
  } finally {
    await admin.end();
  }
}
