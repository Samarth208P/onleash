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
import { createResultSigner, verifyEnvelope } from '@leash/identity';
import { runOnce } from '../dist/worker.js';
import { deliverOnce } from '../dist/outbox.js';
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
const mode = process.argv[2];
const mixed = mode === '--mixed-30' || mode === '--mixed-60';
const sustained = mixed || mode === '--sustained';
assert.equal(
  process.argv.length,
  sustained ? 3 : 2,
  'Expected --sustained, --mixed-30, --mixed-60 or no arguments',
);
const batches = mode === '--mixed-60' ? 2 : 1;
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
  const ids = [];
  let windowStart;
  for (let wave = 1; wave <= waves; wave++) {
    const due = start + wave * waveIntervalMs;
    await wait(Math.max(0, due - performance.now()));
    if (wave === 1) {
      const [sample] = await sql`SELECT clock_timestamp()::text AS instant`;
      windowStart = sample.instant;
    }
    const delay = performance.now() - due;
    assert.ok(delay < waveIntervalMs, 'Load generator missed a wave');
    lag.push(Math.max(0, delay));
    const responses = await Promise.all(
      Array.from({ length: batches }, () => [primary, secondary, secondary])
        .flat()
        .map((fixture) =>
          post('', fixture.credential, { ...fixture.proposal, action: 'github:repo' }, 202),
        ),
    );
    for (const { result, ms } of responses) {
      assert.equal(result.state, 'approved');
      assert.ok(!acceptedIds.has(result.id), 'Repeated proposal');
      acceptedIds.add(result.id);
      ids.push(result.id);
      latencies.push(ms);
    }
    const [row] =
      await sql`SELECT count(*)::int AS n FROM platform_actions WHERE state <> 'verified'`;
    pending.push(row.n);
  }
  return {
    ids,
    windowStart,
    metrics: {
      waves,
      waveIntervalMs,
      lagMs: summary(lag),
      proposalMs: summary(latencies),
      pending,
    },
  };
}

// Keep burst traffic and late completions out of sustained throughput. Include
// slow tail completions in latency so a missed window can't improve the p95.
async function measureWindow(sql, { ids, windowStart, metrics }) {
  const durationMs = waves * waveIntervalMs;
  const rows = await sql`WITH transitions AS (
    SELECT action_id, min(created_at) FILTER (WHERE state='approved') AS approved,
      min(created_at) FILTER (WHERE state='verified') AS verified
    FROM platform_action_transitions WHERE action_id IN ${sql(ids)}
    GROUP BY action_id
  )
  SELECT verified < ${windowStart}::timestamptz + ${durationMs} * interval '1 millisecond' AS on_time,
    ceil(extract(epoch FROM verified-approved)*1000)::int AS latency
  FROM transitions WHERE approved>=${windowStart}::timestamptz AND verified>=approved`;
  assert.equal(rows.length, ids.length, 'Missing or invalid wave transitions');
  return {
    ...metrics,
    durationMs,
    completed: rows.filter((row) => row.on_time).length,
    approvalToVerificationMs: summary(rows.map((row) => row.latency)),
  };
}

// Alternate tenants and exercise real lease, signing and delivery paths.
// Missing consent must result in a signed denial and no provisioned agent.
async function competingQueues(sql, fixtures) {
  const signer = createResultSigner(key('ed25519'));
  const expected = new Map();
  const delivered = new Set();
  const webhook = 'https://receiver.example/hooks';
  for (let i = 0; i < 10; i++) {
    const { org } = fixtures[i % fixtures.length];
    const request = randomUUID();
    const run = randomUUID();
    const input = {
      reference: request,
      action: 'provision',
      checks: ['runtime'],
      webhook_url: webhook,
    };
    await sql.begin(async (tx) => {
      await tx`INSERT INTO agent_requests(id,organization_id,input,state,idempotency_key,input_hash,setup_token_hash,setup_expires_at,deadline)
        VALUES (${request},${org},${tx.json(input)},'provisioning',${request},'fixture',${request},now(),now()+interval '1 hour')`;
      await tx`INSERT INTO check_runs(id,request_id,checks,idempotency_key,input_hash)
        VALUES (${run},${request},'["runtime"]',${run},'fixture')`;
      await tx`UPDATE agent_requests SET latest_run_id=${run} WHERE id=${request}`;
    });
    expected.set(request, org);
  }
  async function receive(url, body, id) {
    assert.equal(url, webhook);
    const envelope = verifyEnvelope(JSON.parse(body), signer.jwks);
    assert.equal(envelope.delivery_id, id);
    assert.equal(expected.get(envelope.request_id), envelope.organization_id);
    const result = verifyEnvelope(envelope.result, signer.jwks);
    assert.equal(result.state, 'action_required');
    assert.equal(result.request_id, envelope.request_id);
    assert.ok(!delivered.has(envelope.request_id));
    delivered.add(envelope.request_id);
    await wait(providerLatencyMs);
    return 204;
  }
  return {
    checks: () => runOnce(sql, {}, signer),
    webhooks: () => deliverOnce(sql, receive),
    async verify() {
      const [row] = await sql`SELECT
        (SELECT count(*)::int FROM check_runs WHERE state='completed' AND attempts=1) AS checks,
        (SELECT count(*)::int FROM outbox WHERE state='delivered' AND attempts=1) AS deliveries,
        (SELECT count(*)::int FROM agents) AS agents`;
      assert.equal(delivered.size, expected.size);
      assert.deepEqual({ ...row }, { checks: expected.size, deliveries: expected.size, agents: 0 });
      return row;
    },
  };
}

async function drain(sql, workerDb, acceptedIds, post, fixtures) {
  const queues = mixed ? await competingQueues(workerDb, fixtures) : undefined;
  const start = performance.now();
  let failed = false;
  const deferrals = [];
  const workers = startBackgroundWorkers(
    {
      checks: queues?.checks ?? (async () => false),
      webhooks: queues?.webhooks ?? (async () => false),
      actions: () => runAction(workerDb, (delay) => deferrals.push(delay)),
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
      if (row.verified === acceptedIds.size) {
        const drainMs = Math.ceil(performance.now() - lastWave);
        const window = load && (await measureWindow(sql, load));
        if (mixed) {
          await wait(Math.max(0, start + (waves + 1) * waveIntervalMs - performance.now()));
          await workers.stop();
          assert.ok(!failed, 'Competing worker failed');
        }
        return {
          load: window,
          drainMs,
          retryDelayMs: summary(deferrals),
          competing: await queues?.verify(),
        };
      }
      await wait(50);
    }
    const states = await sql`SELECT state,count(*)::int AS n FROM platform_actions GROUP BY state`;
    throw Error('Drain timed out: ' + JSON.stringify(states));
  } finally {
    await workers.stop();
  }
}

async function verify(sql, fixtures, acceptedIds, deferred) {
  // A higher rate can exhaust the per-installation minute budget. Accept only
  // retries scheduled before publication and claimed after their deadline.
  const dispatchAttempts = await sql`SELECT kind, ordinal, created_at >=
    lag(retry_at) OVER (PARTITION BY action_id ORDER BY ordinal) AS authorized
    FROM platform_action_attempts`;
  assert.equal(dispatchAttempts.length, acceptedIds.size + deferred);
  for (const attempt of dispatchAttempts) {
    assert.equal(attempt.kind, 'dispatch');
    if (attempt.ordinal > 1) assert.equal(attempt.authorized, true, 'Early or unscheduled retry');
  }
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
    const expected = tenant.count + waves * batches * (tenant === busy ? 1 : 2);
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
    if (batches === 1) assert.equal(attempts, expected + Number(tenant === busy));
    else assert.ok(attempts >= expected + Number(tenant === busy));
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
// Compare completed server requests against the independent loopback client.
// Payload bytes exclude headers, TLS and provider traffic.
const serverStatuses = {};
let responseBytes = 0;
app.addHook('onResponse', async (_, reply) => {
  const code = reply.statusCode;
  serverStatuses[code] = (serverStatuses[code] ?? 0) + 1;
  responseBytes += Number(reply.getHeader('content-length'));
});

async function databaseBytes() {
  const [row] = await sql`SELECT sum(pg_total_relation_size(c.oid))::bigint AS bytes
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=${schema} AND c.relkind IN ('r','S')`;
  const bytes = Number(row.bytes);
  assert.ok(Number.isSafeInteger(bytes) && bytes > 0);
  return bytes;
}

let created = false;
try {
  await admin`CREATE SCHEMA ${admin(schema)}`;
  created = true;
  await migrate(sql);
  const openingBytes = await databaseBytes();
  const fixtures = await Promise.all(tenants.map((t) => seed(sql, t, mixed ? 50 : 30)));
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const statuses = {};
  const post = client(origin, statuses);
  const { acceptedIds, ...traffic } = await burst(post, fixtures);
  const workerStart = performance.now();
  const timing = await drain(sql, workerDb, acceptedIds, post, fixtures);
  const workerMs = Math.ceil(performance.now() - workerStart);
  const results = await verify(sql, fixtures, acceptedIds, timing.retryDelayMs.samples);
  assert.deepEqual(serverStatuses, statuses, 'Client and server request counts differ');
  assert.ok(Number.isSafeInteger(responseBytes) && responseBytes > 0);
  console.log(
    JSON.stringify({
      usage: {
        measuredAt: new Date().toISOString(),
        serverStatuses,
        responseBytes,
        workerMs,
        openingBytes,
        closingBytes: await databaseBytes(),
      },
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
