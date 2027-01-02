import { once } from 'node:events';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

// Only the disposable API login crosses IPC. The parent owns workers and simulated GitHub.
const [{ dist, endpoint, schema, settings, port }] = await once(process, 'message');
const load = (file) => import(pathToFileURL(join(dist, file)).href);
globalThis.fetch = async () => {
  throw new Error('Unexpected outbound request in rollback API');
};
const { buildApp } = await load('app.js');
const { connectDatabase, assertMigrationReady } = await load('database.js');
const { checkServicePrivileges } = await load('service-binding.js');
const sql = connectDatabase(endpoint, schema);
let app;
try {
  await assertMigrationReady(sql, globalThis.AbortSignal.timeout(5000));
  await sql.begin('read only', (tx) => checkServicePrivileges(tx, 'api'));
  app = buildApp({ ...settings, sql });
  const origin = await app.listen({ host: '127.0.0.1', port });
  const disconnected = once(process, 'disconnect');
  process.send(origin);
  await disconnected;
} finally {
  await app?.close();
  await sql.end();
}
