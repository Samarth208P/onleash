import { spawnSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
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

export async function restoreFixture(
  container: string,
  schema: string,
  signingKey: string,
  inspect: (db: Database, pem: string, restoreMs: number) => Promise<void>,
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
  const recoverKey = protect(Buffer.from(signingKey));
  const recoverDump = protect(pg('pg_dump', ['-Fc', '-n', schema, '-d', 'postgres']));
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
    await inspect(db, key.toString(), Math.round(performance.now() - start));
  } finally {
    key.fill(0);
    await db.end();
  }
}
