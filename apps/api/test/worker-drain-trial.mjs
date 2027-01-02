import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { buildApp } from '../dist/app.js';
import { connectDatabase } from '../dist/database.js';
import { handleWorkerRequest } from '../dist/on-demand-worker.js';
import { checkServicePrivileges } from '../dist/service-binding.js';
import { fixtureProvider, key, seed } from './action-fixture.mjs';
import { restrictedFixture } from './restricted-fixture.mjs';

// Standalone, loopback only. No provider credentials or hosted configuration.
const { admin, schema, endpoint, provision, close } = restrictedFixture(
  process.env.TEST_DATABASE_URL,
);
const slow = { name: 'slow', repo: 'fixture/slow', installation: 123 };
const fast = { name: 'fast', repo: 'fixture/fast', installation: 456 };
const throttleMs = 2000;
const provider = fixtureProvider([slow, fast], { throttleMs });
globalThis.fetch = provider.fetch;
const secret = randomUUID();
const signingKey = key('ed25519');
const setupSecret = randomUUID();
process.env = {
  DATABASE_URL: endpoint('worker'),
  DATABASE_SCHEMA: schema,
  LEASH_SETUP_SECRET: setupSecret,
  LEASH_SIGNING_KEY: signingKey,
  LEASH_WORKER_SECRET: secret,
  ONLEASH_WORKER_MODE: 'ready',
  ONLEASH_ACTIONS_ENABLED: 'true',
  ONLEASH_GITHUB_APP_ID: '123',
  ONLEASH_GITHUB_PRIVATE_KEY: key('rsa'),
  ONLEASH_CAPACITY_PERCENT: '0',
};
const api = connectDatabase(endpoint('api'), schema);
const app = buildApp({ sql: api, signingKey, setupSecret, publicUrl: 'http://127.0.0.1' });

async function wake(path, expected = 204) {
  const result = await handleWorkerRequest(
    new globalThis.Request('http://127.0.0.1/' + path, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + secret },
    }),
  );
  assert.equal(result.status, expected);
  assert.equal(await result.text(), '');
}

async function post(token, path, payload, status) {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/platform/actions' + path,
    headers: { authorization: 'Bearer ' + token, 'idempotency-key': randomUUID() },
    payload,
  });
  assert.equal(response.statusCode, status);
  return response.json();
}

async function verified() {
  const [row] = await admin`SELECT count(*)::int AS n FROM platform_actions WHERE state='verified'`;
  return row.n;
}
try {
  await provision();
  await api.begin('read only', (tx) => checkServicePrivileges(tx, 'api'));
  const worker = connectDatabase(endpoint('worker'), schema);
  try {
    await worker.begin('read only', (tx) => checkServicePrivileges(tx, 'worker'));
  } finally {
    await worker.end();
  }
  const a = await seed(admin, fast);
  const b = await seed(admin, slow);
  for (let i = 0; i < 7; i++)
    await post(a.credential, '', { ...a.proposal, action: 'github:repo' }, 202);
  await wake('ready');
  await wake('drain', 404);
  assert.equal(provider.calls.length, 0);
  process.env.ONLEASH_WORKER_MODE = 'drain';
  await Promise.all([wake('drain'), wake('drain', 409)]);
  assert.equal(await verified(), 5);
  await wake('drain');
  assert.equal(await verified(), 7);

  const pending = await post(
    b.credential,
    '',
    { ...b.proposal, action: 'github:comment', issue: 1, body: 'Synthetic worker trial' },
    202,
  );
  assert.equal(pending.state, 'pending');
  await wake('drain');
  assert.equal(provider.publications, 0);
  await post(
    b.session,
    '/' + pending.id + '/decision',
    { decision: 'approve', digest: pending.digest },
    200,
  );
  // Revoke an already queued read before the next wake. Only its peer can dispatch.
  const revoked = await post(a.credential, '', { ...a.proposal, action: 'github:repo' }, 202);
  assert.equal(revoked.state, 'approved');
  await admin`UPDATE platform_connections SET revoked_at=now() WHERE id=${a.connection}`;
  const before = provider.calls.length;
  await wake('drain');
  assert.ok(provider.calls.slice(before).every((c) => c.tenant === slow));
  const [cancelled] = await admin`SELECT state FROM platform_actions WHERE id=${revoked.id}`;
  assert.equal(cancelled.state, 'cancelled');
  assert.equal(await verified(), 8);
  assert.equal(provider.publications, 1);
  const calls = provider.calls.filter((c) => c.tenant === slow);
  assert.ok(
    calls[1].at >= provider.limitedAt + throttleMs,
    'Worker retried before the provider deadline',
  );
  const [retry] =
    await admin`SELECT second.created_at>=first.retry_at AS timely FROM platform_action_attempts first
 JOIN platform_action_attempts second USING(action_id)
 WHERE first.action_id=${pending.id} AND first.ordinal=1 AND second.ordinal=2`;
  assert.equal(retry?.timely, true);
  const count = provider.calls.length;
  await wake('drain');
  assert.equal(provider.calls.length, count);
  const [totals] =
    await admin`SELECT (SELECT count(*)::int FROM platform_action_receipts) AS receipts,
 (SELECT count(*)::int FROM platform_execution_usage) AS charges`;
  assert.deepEqual({ ...totals }, { receipts: 8, charges: 8 });
  process.stdout.write(JSON.stringify({ ...totals, publications: provider.publications }) + '\n');
} finally {
  try {
    await app.close();
    await api.end();
  } finally {
    await close();
  }
}
