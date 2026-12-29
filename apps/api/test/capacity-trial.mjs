import assert from 'node:assert/strict';
import process from 'node:process';
import { URL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { buildApp } from '../dist/app.js';
import { startBackgroundWorkers } from '../dist/background.js';
import { connectDatabase, createOrganization, migrate, sha256 } from '../dist/database.js';
import { runAction } from '../dist/services/actions/index.js';

// Standalone process. Only the loopback HTTP client below can use the real network.
const { Response, AbortSignal, console } = globalThis;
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
const throttleMs = 3000;
const providerLatencyMs = 25;
const busy = { name: 'busy', count: 20, installation: 11, repo: 'fixture/busy' };
const quiet = { name: 'quiet', count: 4, installation: 22, repo: 'fixture/quiet' };
const tenants = [busy, quiet];
const comments = new Map();
const calls = [];
let limitedAt;

// Only in-memory fixtures. Unknown routes and mismatched installation tokens fail the drill.
globalThis.fetch = async (input, init) => {
  const { origin, pathname } = new URL(input);
  assert.equal(origin, 'https://api.github.com');
  const at = performance.now();
  await wait(providerLatencyMs);
  const tenant = tenants.find(
    (t) =>
      pathname === '/app/installations/' + t.installation + '/access_tokens' ||
      pathname === '/repos/' + t.repo ||
      pathname.startsWith('/repos/' + t.repo + '/'),
  );
  assert.ok(tenant, 'Unexpected provider route');
  calls.push({ tenant, at });
  const token = 'fixture-' + tenant.installation;
  if (pathname.endsWith('/access_tokens')) {
    if (tenant === busy && limitedAt === undefined) {
      limitedAt = performance.now();
      return new Response(null, {
        status: 429,
        headers: { 'retry-after': String(throttleMs / 1000) },
      });
    }
    return Response.json({ token });
  }
  assert.equal(init.headers.Authorization, 'Bearer ' + token);
  const base = '/repos/' + tenant.repo;
  if (pathname === base)
    return Response.json({
      id: tenant.installation,
      full_name: tenant.repo,
      archived: false,
      disabled: false,
      has_issues: true,
      description: null,
    });
  const issue = base + '/issues/1';
  if (pathname === issue) return Response.json({ id: 1, number: 1, title: 'Trial' });
  if (pathname === issue + '/comments' && init.method === 'POST') {
    assert.ok(!comments.has(tenant), 'Duplicate publication');
    const comment = {
      id: tenant.installation,
      body: JSON.parse(init.body).body,
      issue_url: origin + issue,
      performed_via_github_app: { id: 123 },
    };
    comments.set(tenant, comment);
    return Response.json(comment);
  }
  assert.equal(pathname, base + '/issues/comments/' + tenant.installation);
  return Response.json(comments.get(tenant));
};

function key(type) {
  return generateKeyPairSync(type, type === 'rsa' ? { modulusLength: 2048 } : {})
    .privateKey.export({ format: 'pem', type: 'pkcs8' })
    .toString();
}
Object.assign(process.env, {
  ONLEASH_GITHUB_APP_ID: '123',
  ONLEASH_GITHUB_PRIVATE_KEY: key('rsa'),
  ONLEASH_ACTIONS_ENABLED: 'true',
  ONLEASH_CAPACITY_PERCENT: '0',
  ONLEASH_ACTION_BATCH_COUNT: '10',
  ONLEASH_ACTION_BATCH_MS: '4000',
});

async function seed(sql, tenant) {
  const { organization_id: org, api_key: credential } = await createOrganization(sql, tenant.name);
  const agent = randomUUID(),
    event = randomUUID(),
    connection = randomUUID(),
    owner = randomUUID();
  const session = randomBytes(32).toString('base64url'),
    access = randomBytes(32).toString('base64url');
  await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES(${sha256(session)},${owner},now()+interval '1 hour')`;
  await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,allow_issues,allow_comments)
    VALUES(${org},123,${tenant.installation},${tenant.repo},${tenant.installation},true,true)`;
  await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key) VALUES(${agent},${owner},'Trial','','',${'fixture-' + agent})`;
  await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES(${event},${org},'{}',now()+interval '1 hour')`;
  await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at)
    VALUES(${connection},${agent},${event},'docs','["github:repo","github:comment"]',${'github:' + tenant.repo},30,now()+interval '1 hour')`;
  await sql`INSERT INTO platform_tokens(token_hash,connection_id,expires_at) VALUES(${sha256(access)},${connection},now()+interval '1 hour')`;
  return {
    tenant,
    org,
    credential,
    session,
    connection,
    proposal: { connection_id: connection, access_token: access, repo: tenant.repo },
  };
}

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

async function burst(origin, fixtures) {
  const statuses = {};
  async function post(path, credential, body, expected, idempotency = randomUUID()) {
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
  }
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
    statuses,
    burstMs: Math.round(burstMs),
    proposalMs: summary(accepted.map((a) => a.ms)),
    approvalMs: summary(approvals),
  };
}

async function drain(sql, workerDb, total) {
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
    while (performance.now() - start < 30000) {
      assert.ok(!failed, 'Worker failed');
      const [row] =
        await sql`SELECT count(*)::int AS verified FROM platform_actions WHERE state='verified'`;
      if (row.verified === total) return Math.round(performance.now() - start);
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
    const rows = await sql`SELECT p.id,p.action,r.receipt,
      extract(epoch from r.created_at-p.created_at)*1000 AS latency,
      (SELECT count(*)::int FROM platform_action_attempts WHERE action_id=p.id) AS attempts
      FROM platform_actions p JOIN platform_action_receipts r ON r.action_id=p.id
      JOIN platform_execution_usage u ON u.operation_id=p.id AND u.organization_id=p.organization_id
      WHERE p.organization_id=${org} AND p.connection_id=${connection} AND p.state='verified'`;
    assert.equal(rows.length, tenant.count);
    assert.equal(new Set(rows.map((row) => row.id)).size, tenant.count);
    const [grant] = await sql`SELECT used_calls FROM platform_connections WHERE id=${connection}`;
    assert.equal(grant.used_calls, tenant.count);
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
    assert.equal(attempts, tenant.count + Number(tenant === busy));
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
  const { acceptedIds, ...traffic } = await burst(origin, fixtures);
  const drainMs = await drain(sql, workerDb, acceptedIds.size);
  const results = await verify(sql, fixtures, acceptedIds);
  console.log(
    JSON.stringify({
      ...traffic,
      providerLatencyMs,
      throttleMs,
      providerCalls: calls.length,
      drainMs,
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
