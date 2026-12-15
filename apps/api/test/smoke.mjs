import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import {
  bundledMigrations,
  connectDatabase,
  createOrganization,
  migrate,
} from '../dist/database.js';

// Exercise the shipped JavaScript entrypoint over HTTP, without tsx resolution or test adapters.
assert.ok(process.env.TEST_DATABASE_URL, 'TEST_DATABASE_URL is required for the smoke test');
const admin = connectDatabase(process.env.TEST_DATABASE_URL);
const name = `smoke_${randomUUID().replaceAll('-', '')}`;
const directory = await mkdtemp(join(tmpdir(), 'leash-smoke-'));
let sql;
let child;
let stopped;
let created = false;
try {
  await admin`CREATE DATABASE ${admin(name)}`;
  created = true;
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.pathname = `/${name}`;
  sql = connectDatabase(url.href);
  await migrate(sql);
  await migrate(sql); // An already-applied migration must be safe to re-run.
  const organization = await createOrganization(sql, 'Compiled smoke fixture');
  const keyFile = join(directory, 'signing.pem');
  await writeFile(
    keyFile,
    generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }),
    { mode: 0o600 },
  );
  const socket = createServer();
  await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise((resolve, reject) =>
    socket.close((error) => (error ? reject(error) : resolve())),
  );
  const origin = `http://127.0.0.1:${port}`;
  const startApi = () =>
    spawn(process.execPath, [fileURLToPath(new URL('../dist/index.js', import.meta.url))], {
      stdio: 'ignore',
      windowsHide: true,
      env: {
        ...process.env,
        DATABASE_URL: url.href,
        DATABASE_SCHEMA: 'public',
        LEASH_SIGNING_KEY_FILE: keyFile,
        LEASH_SETUP_SECRET: randomBytes(32).toString('base64url'),
        PUBLIC_API_URL: origin,
        HOST: '127.0.0.1',
        PORT: String(port),
      },
    });
  // Only this disposable database is mutated. Save the genuine checksum for recovery.
  const [{ checksum }] = await sql`SELECT checksum FROM leash_migrations WHERE version = 1`;
  await sql`UPDATE leash_migrations SET checksum = 'mismatch' WHERE version = 1`;
  child = startApi();
  stopped = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  let timedOut = false;
  const timeout = globalThis.setTimeout(() => {
    timedOut = true;
    child.kill();
  }, 10000);
  try {
    assert.equal(await stopped, 1, 'Startup must reject an incompatible ledger');
    assert.equal(timedOut, false, 'Incompatible startup must exit on its own');
  } finally {
    globalThis.clearTimeout(timeout);
  }
  await sql`UPDATE leash_migrations SET checksum = ${checksum} WHERE version = 1`;
  child = startApi();
  stopped = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  let ready;
  for (let i = 0; i < 100; i++) {
    ready = await globalThis.fetch(`${origin}/ready`).catch(() => null);
    if (ready?.ok || child.exitCode !== null) break;
    await setTimeout(100);
  }
  assert.equal(ready?.status, 200, 'Compiled API must become ready');
  // Hold a real lock in the disposable database until the probe has timed out and cancelled.
  await sql.begin(async (tx) => {
    await tx`LOCK TABLE leash_migrations IN ACCESS EXCLUSIVE MODE`;
    const probes = await Promise.all(
      Array.from({ length: 3 }, () =>
        globalThis.fetch(`${origin}/ready`, { signal: globalThis.AbortSignal.timeout(12000) }),
      ),
    );
    assert.ok(probes.every((probe) => probe.status === 503));
    assert.equal((await globalThis.fetch(`${origin}/health`)).status, 200);
    let waiting;
    for (let i = 0; i < 50; i++) {
      const [row] = await sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
        AND query LIKE 'SELECT version, checksum FROM leash_migrations%'`;
      waiting = row.waiting;
      if (waiting === 0) break;
      await setTimeout(100);
    }
    assert.equal(waiting, 0, 'Timed-out readiness query must release its database waiter');
  });
  assert.equal((await globalThis.fetch(`${origin}/ready`)).status, 200);
  await sql`INSERT INTO leash_migrations(version, checksum) VALUES (${bundledMigrations().length + 1}, 'future')`;
  const drift = await globalThis.fetch(`${origin}/ready`);
  assert.equal(drift.status, 503);
  assert.deepEqual(await drift.json(), { status: 'unavailable' });
  assert.equal((await globalThis.fetch(`${origin}/health`)).status, 200);
  await sql`DELETE FROM leash_migrations WHERE version = ${bundledMigrations().length + 1}`;
  assert.equal((await globalThis.fetch(`${origin}/ready`)).status, 200);
  assert.equal((await globalThis.fetch(`${origin}/v1/agent-requests`)).status, 401);
  const keys = await (await globalThis.fetch(`${origin}/.well-known/leash-keys`)).json();
  assert.equal(keys.keys[0].crv, 'Ed25519');
  assert.equal(keys.keys[0].d, undefined);
  const response = await globalThis.fetch(`${origin}/v1/agent-requests`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${organization.api_key}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': 'compiled-smoke',
    },
    body: JSON.stringify({
      reference: 'compiled-smoke',
      action: 'provision',
      checks: ['operator_consent', 'runtime'],
      resource_scope: { repo: 'Samarth208P/onleash', permissions: ['contents:read'] },
      deadline: new Date(Date.now() + 3600_000).toISOString(),
    }),
  });
  assert.equal(response.status, 201, await response.text());
  process.stdout.write(
    'Compiled API smoke passed: startup, migration, auth, keys, request creation.\n',
  );
} finally {
  if (child && child.exitCode === null) child.kill('SIGTERM');
  if (stopped) await stopped;
  if (sql) await sql.end({ timeout: 5 });
  if (created) await admin`DROP DATABASE ${admin(name)} WITH (FORCE)`;
  await admin.end({ timeout: 5 });
  // directory is the absolute directory this test alone just created under the OS temp root.
  await rm(directory, { recursive: true, force: true });
}
