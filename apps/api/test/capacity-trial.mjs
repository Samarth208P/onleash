import assert from 'node:assert/strict';
import process from 'node:process';
import { URL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { randomBytes, randomUUID } from 'node:crypto';
import { fixtureProvider, key, seed } from './action-fixture.mjs';
import { setTimeout as wait } from 'node:timers/promises';
import { buildApp } from '../dist/app.js';
import { startBackgroundWorkers } from '../dist/background.js';
import { connectDatabase, migrate } from '../dist/database.js';
import { runAction } from '../dist/services/actions/index.js';

// Standalone process. Only the loopback HTTP client below can use the real network.
const { AbortSignal, console } = globalThis;
assert.ok(process.env.TEST_DATABASE_URL, 'Use disposable loopback PostgreSQL');
const url = new URL(process.env.TEST_DATABASE_URL);
assert.ok(
  ['postgres:', 'postgresql:'].includes(url.protocol) &&
    url.hostname === '127.0.0.1' &&
    !url.search &&
    !url.hash,
  'Use disposable loopback PostgreSQL',
);
const localFetch = globalThis.fetch;
const sustained = process.argv[2] === '--sustained';
assert.equal(process.argv.length, sustained ? 3 : 2, 'Expected no arguments or --sustained');
const waves = sustained ? 10 : 0;
const waveIntervalMs = 6000;
const throttleMs = 3000;
const providerLatencyMs = 25;
const busy = { name: 'busy', count: 20, installation: 11, repo: 'fixture/busy' };
const quiet = { name: 'quiet', count: 4, installation: 22, repo: 'fixture/quiet' };
const tenants = [busy, quiet];
const provider = fixtureProvider(tenants, { providerLatencyMs, throttleMs });
const { comments, calls } = provider;
globalThis.fetch = provider.fetch;
Object.assign(process.env, {
  ONLEASH_GITHUB_APP_ID: '123',
  ONLEASH_GITHUB_PRIVATE_KEY: key('rsa'),
  ONLEASH_ACTIONS_ENABLED: 'true',
  ONLEASH_CAPACITY_PERCENT: '0',
  ONLEASH_ACTION_BATCH_COUNT: '10',
  ONLEASH_ACTION_BATCH_MS: '4000',
});

function summary(values) {
  const sorted = [...values].sort((a, b) => a - b);
  assert.ok(sorted.length);
  const percentile = (p) => Math.round(sorted[Math.ceil(p * sorted.length) - 1] * 10) / 10;
  return {
    samples: sorted.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
    max: percentile(1),
  };
}

function client(origin, statuses) {
  return async function post(path, credential, body, expected, idempotency = randomUUID()) {
    const start = performance.now();
    const response = await localFetch(origin + '/v1/platform/actions' + path, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        authorization: 'Bearer ' + credential,
        'content-type': 'application/json',
        'idempotency-key': idempotency,
      },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    statuses[response.status] = (statuses[response.status] ?? 0) + 1;
    assert.equal(
      response.status,
      expected,
      'Unexpected status ' + response.status + ' for ' + (path ? 'decision' : 'proposal'),
    );
    return { result, ms: performance.now() - start };
  };
}

async function burst(post, fixtures) {
  const submissions = fixtures.flatMap((fixture) =>
    Array.from({ length: fixture.tenant.count }, (_, i) => ({
      fixture,
      idempotency: randomUUID(),
      body: {
        ...fixture.proposal,
        ...(i === 0
          ? { action: 'github:comment', issue: 1, body: 'Fixture approval' }
          : { action: 'github:repo' }),
      },
    })),
  );
  const start = performance.now();
  const accepted = await Promise.all(
    submissions.map(async (item) => ({
      ...item,
      ...(await post('', item.fixture.credential, item.body, 202, item.idempotency)),
    })),
  );
  const burstMs = performance.now() - start;
  const acceptedIds = new Set(accepted.map((a) => a.result.id));
  assert.equal(acceptedIds.size, accepted.length);
  const overflow = await post(
    '',
    fixtures[0].credential,
    { ...fixtures[0].proposal, action: 'github:repo' },
    429,
  );
  assert.equal(overflow.result.error.code, 'pending_limit');
  const approvals = [];
  for (const { fixture, body, idempotency, result } of accepted.filter(
    (a) => a.body.action === 'github:comment',
  )) {
    assert.equal(result.state, 'pending');
    const replay = await post('', fixture.credential, body, 202, idempotency);
    assert.equal(replay.result.id, result.id);
    const path = '/' + result.id + '/decision';
    const input = { decision: 'approve', digest: result.digest };
    await post(path, fixtures.find((f) => f !== fixture).session, input, 404);
    const approval = await post(path, fixture.session, input, 200);
    assert.equal(approval.result.state, 'approved');
    approvals.push(approval.ms);
  }
  return {
    acceptedIds,
    burstMs: Math.round(burstMs),
    proposalMs: summary(accepted.map((a) => a.ms)),
    approvalMs: summary(approvals),
  };
}

async function sustain(sql, post, fixtures, acceptedIds, start) {
  const [primary, secondary] = fixtures;
  const latencies = [];
  const pending = [];
  const lag = [];
  for (let wave = 1; wave <= waves; wave++) {
    const due = start + wave * waveIntervalMs;
    await wait(Math.max(0, due - performance.now()));
    const delay = performance.now() - due;
    assert.ok(delay < waveIntervalMs, 'Load generator missed a wave');
    lag.push(Math.max(0, delay));
    const responses = await Promise.all(
      [primary, secondary, secondary].map((fixture) =>
        post('', fixture.credential, { ...fixture.proposal, action: 'github:repo' }, 202),
      ),
    );
    for (const { result, ms } of responses) {
      assert.equal(result.state, 'approved');
      assert.ok(!acceptedIds.has(result.id), 'Repeated proposal');
      acceptedIds.add(result.id);
      latencies.push(ms);
    }
    const [row] =
      await sql`SELECT count(*)::int AS n FROM platform_actions WHERE state <> 'verified'`;
    pending.push(row.n);
  }
  return { waves, waveIntervalMs, lagMs: summary(lag), proposalMs: summary(latencies), pending };
}

async function drain(sql, workerDb, acceptedIds, post, fixtures) {
  const start = performance.now();
  let failed = false;
  const workers = startBackgroundWorkers(
    {
      checks: async () => false,
      webhooks: async () => false,
      actions: () => runAction(workerDb),
    },
    () => {
      failed = true;
    },
    5000,
  );
  try {
    const load = sustained ? await sustain(sql, post, fixtures, acceptedIds, start) : undefined;
    const lastWave = sustained ? performance.now() : start;
    while (performance.now() - lastWave < 30000) {
      assert.ok(!failed, 'Worker failed');
      const [row] =
        await sql`SELECT count(*)::int AS verified FROM platform_actions WHERE state='verified'`;
      if (row.verified === acceptedIds.size)
        return { load, drainMs: Math.round(performance.now() - lastWave) };
      await wait(50);
    }
    const states = await sql`SELECT state,count(*)::int AS n FROM platform_actions GROUP BY state`;
    throw Error('Drain timed out: ' + JSON.stringify(states));
  } finally {
    await workers.stop();
  }
}

async function verify(sql, fixtures, acceptedIds) {
  const [totals] = await sql`SELECT
    (SELECT count(*)::int FROM platform_actions) AS actions,
    (SELECT count(*)::int FROM platform_action_receipts) AS receipts,
    (SELECT count(*)::int FROM platform_execution_usage) AS charges`;
  for (const [name, count] of Object.entries(totals)) assert.equal(count, acceptedIds.size, name);
  assert.equal(comments.size, 2);
  assert.equal(provider.publications, 2);
  const { limitedAt } = provider;
  assert.ok(limitedAt !== undefined);
  const inDelay = calls.filter((c) => c.at > limitedAt && c.at < limitedAt + throttleMs);
  assert.ok(
    inDelay.some((c) => c.tenant === quiet),
    'No progress during the peer delay',
  );
  assert.ok(
    inDelay.every((c) => c.tenant === quiet),
    'Installation retried before Retry-After',
  );
  const results = {};
  for (const { tenant, org, connection } of fixtures) {
    const expected = tenant.count + waves * (tenant === busy ? 1 : 2);
    const rows = await sql`SELECT p.id,p.action,r.receipt,
      extract(epoch from r.created_at-p.created_at)*1000 AS latency,
      (SELECT count(*)::int FROM platform_action_attempts WHERE action_id=p.id) AS attempts
      FROM platform_actions p JOIN platform_action_receipts r ON r.action_id=p.id
      JOIN platform_execution_usage u ON u.operation_id=p.id AND u.organization_id=p.organization_id
      WHERE p.organization_id=${org} AND p.connection_id=${connection} AND p.state='verified'`;
    assert.equal(rows.length, expected);
    assert.equal(new Set(rows.map((row) => row.id)).size, expected);
    const [grant] = await sql`SELECT used_calls FROM platform_connections WHERE id=${connection}`;
    assert.equal(grant.used_calls, expected);
    for (const row of rows) {
      assert.ok(acceptedIds.delete(row.id), 'Unexpected or duplicate receipt');
      assert.equal(row.receipt.id, tenant.installation);
      if (row.action === 'github:comment')
        assert.equal(
          comments.get(tenant).body,
          'Fixture approval\n\n<!-- onleash:' + row.id + ' -->',
        );
    }
    const attempts = rows.reduce((sum, r) => sum + r.attempts, 0);
    assert.equal(attempts, expected + Number(tenant === busy));
    results[tenant.name] = { attempts, receiptMs: summary(rows.map((row) => Number(row.latency))) };
  }
  assert.equal(acceptedIds.size, 0);
  return results;
}

const schema = 'capacity_' + randomUUID().replaceAll('-', '');
const admin = connectDatabase(url.href);
const sql = connectDatabase(url.href, schema);
const workerDb = connectDatabase(url.href, schema);
const app = buildApp({
  sql,
  signingKey: key('ed25519'),
  setupSecret: randomBytes(32).toString('hex'),
  publicUrl: 'http://127.0.0.1',
});
let created = false;
try {
  await admin`CREATE SCHEMA ${admin(schema)}`;
  created = true;
  await migrate(sql);
  const fixtures = await Promise.all(tenants.map((t) => seed(sql, t)));
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const statuses = {};
  const post = client(origin, statuses);
  const { acceptedIds, ...traffic } = await burst(post, fixtures);
  const timing = await drain(sql, workerDb, acceptedIds, post, fixtures);
  const results = await verify(sql, fixtures, acceptedIds);
  console.log(
    JSON.stringify({
      ...traffic,
      providerLatencyMs,
      throttleMs,
      providerCalls: calls.length,
      statuses,
      ...timing,
      results,
    }),
  );
} finally {
  app.server.closeAllConnections();
  await app.close();
  await Promise.all([sql.end(), workerDb.end()]);
  try {
    if (created) await admin`DROP SCHEMA ${admin(schema)} CASCADE`;
  } finally {
    await admin.end();
  }
}
