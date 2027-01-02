import { spawnSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { assertMigrationReady, connectDatabase, type Database } from '../src/database.js';

// Model two independently protected in-memory copies. No real recovery material is read.
function protect(bytes: Buffer) {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const sealed = Buffer.concat([cipher.update(bytes), cipher.final()]);
  const tag = cipher.getAuthTag();
  bytes.fill(0);
  return () => {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    key.fill(0);
    return Buffer.concat([decipher.update(sealed), decipher.final()]);
  };
}

// The fixture is quiescent during capture. Compare the exact rows, including the
// migration ledger, before reconciling a delivery changes the restored outbox.
async function manifest(db: Database) {
  const tables = await db<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname=current_schema() ORDER BY tablename`;
  if (!tables.length) throw Error('Missing restore fixture tables');
  const entries = [];
  for (const { tablename } of tables) {
    const rows = await db<{ data: string }[]>`
      SELECT to_jsonb(t)::text AS data FROM ${db(tablename)} AS t ORDER BY to_jsonb(t)::text COLLATE "C"`;
    const digest = createHash('sha256');
    for (const row of rows) digest.update(row.data).update('\n');
    entries.push({ table: tablename, count: rows.length, digest: digest.digest('hex') });
  }
  return entries;
}

export async function restoreFixture(
  container: string,
  schema: string,
  original: Database,
  signingKey: string,
  inspect: (db: Database, pem: string) => Promise<void>,
) {
  if (!/^onleash-restore-[a-f0-9-]{36}$/.test(container) || !/^test_[a-f0-9]{32}$/.test(schema))
    throw Error('Expected a disposable restore fixture');
  function docker(args: string[], input?: Buffer) {
    const result = spawnSync('docker', args, {
      input,
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 32 * 1024 * 1024,
    });
    if (result.status !== 0) throw Error('Disposable PostgreSQL command failed: ' + args[0]);
    return result.stdout;
  }
  const source = new URL(process.env.TEST_DATABASE_URL!);
  if (
    source.hostname !== '127.0.0.1' ||
    source.pathname !== '/postgres' ||
    source.search ||
    source.hash ||
    docker(['port', container, '5432/tcp']).toString().trim() !== source.host
  )
    throw Error('Restore fixture does not match the test database');
  const pg = (tool: string, args: string[], input?: Buffer) =>
    docker(['exec', '-i', container, tool, '-U', 'postgres', ...args], input);
  const before = await manifest(original);
  const recoverKey = protect(Buffer.from(signingKey));
  const capture = performance.now();
  const recoverDump = protect(pg('pg_dump', ['-Fc', '-n', schema, '-d', 'postgres']));
  // Model one acknowledged write between the snapshot and a simulated outage.
  const marker = randomUUID();
  await original`INSERT INTO platform_challenges (id,subject,purpose,message,expires_at)
    VALUES (${marker},'restore-fixture','login','after backup',now()+interval '1 hour')`;
  const start = performance.now();
  pg('createdb', ['restored']);
  const dump = recoverDump();
  try {
    pg(
      'pg_restore',
      ['--single-transaction', '--no-owner', '--no-privileges', '-d', 'restored'],
      dump,
    );
  } finally {
    dump.fill(0);
  }
  source.pathname = '/restored';
  const db = connectDatabase(source.href, schema);
  const key = recoverKey();
  try {
    await assertMigrationReady(db, AbortSignal.timeout(5000));
    const restored = await manifest(db);
    if (JSON.stringify(restored) !== JSON.stringify(before))
      throw Error('Restored table counts or contents differ from the backup');
    const lost = await original`SELECT id FROM platform_challenges WHERE id=${marker}`;
    if (
      lost.length !== 1 ||
      (await db`SELECT id FROM platform_challenges WHERE id=${marker}`).length
    )
      throw Error('Unexpected recovery boundary');
    const restoreMs = Math.round(performance.now() - start);
    await inspect(db, key.toString());
    return {
      restoreMs,
      reconciledMs: Math.round(performance.now() - start),
      recoveryPointUpperBoundMs: Math.ceil(start - capture),
      tables: restored.length,
      rows: restored.reduce((total, entry) => total + entry.count, 0),
      postBackupRowsLost: lost.length,
    };
  } finally {
    key.fill(0);
    await db.end();
  }
}
