import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { setTimeout as wait } from 'node:timers/promises';
import { URL } from 'node:url';
import {
  assertMigrationReady,
  bundledMigrations,
  connectDatabase,
  migrate,
  sha256,
} from '../dist/database.js';

const input = process.env.TEST_DATABASE_URL;
assert.ok(input && URL.canParse(input), 'Expected disposable PostgreSQL');
const url = new URL(input);
assert.ok(
  ['postgres:', 'postgresql:'].includes(url.protocol) &&
    url.hostname === '127.0.0.1' &&
    !url.search &&
    !url.hash,
  'Use disposable loopback PostgreSQL',
);
const migrations = bundledMigrations();
assert.equal(migrations.at(-1).version, 46, 'Reassess the load fixture for the new migration');
const schema = 'migration_load_' + randomUUID().replaceAll('-', '');
const db = connectDatabase(url.href, schema);
const org = randomUUID();
const binding = randomUUID();
const count = 50000;
const workspaces = 10000;
const now = () => performance.now();

async function seed() {
  await db.begin(async (tx) => {
    await tx`CREATE SCHEMA ${tx(schema)}`;
    await tx`CREATE TABLE leash_migrations (version integer PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`;
    for (const m of migrations.slice(0, 41)) {
      await tx.unsafe(m.migration);
      await tx`INSERT INTO leash_migrations(version,checksum) VALUES (${m.version},${m.checksum})`;
    }
    await tx`INSERT INTO organizations(id,name,api_key_hash) VALUES (${org},'Synthetic','fixture')`;
    await seedConnections(tx);
    await tx`WITH added AS (
      INSERT INTO organizations(id,name,api_key_hash)
      SELECT gen_random_uuid(),'Load ' || i,'load-' || i FROM generate_series(1,${workspaces}::int) i
      RETURNING id
    ), numbered AS (SELECT id, row_number() OVER () + 100 AS n FROM added)
    INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id)
    SELECT id,123,n,'fixture/load-' || n,n FROM numbered`;
    await tx`INSERT INTO agent_requests(id,organization_id,input,state,idempotency_key,input_hash,setup_token_hash,setup_expires_at,deadline)
      SELECT gen_random_uuid(),${org},'{}','completed',i::text,'fixture',i::text,now(),now()
      FROM generate_series(1,${count}::int) i`;
  });
}

// Upgrade grants from before installation pinning. Keep the timestamps explicit
// because every insert in the fixture shares one transaction timestamp.
async function seedConnections(tx) {
  const agent = randomUUID();
  await tx`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key)
    VALUES (${agent},'fixture','Upgrade','','','fixture-key')`;
  await tx`INSERT INTO platform_github_bindings(id,organization_id,app_id,installation_id,repository,repository_id,created_at)
    VALUES (${binding},${org},123,11,'fixture/docs',1,now()-interval '1 hour')`;
  for (const scenario of ['live', 'older', 'revoked', 'expired', 'closed', 'other']) {
    const event = randomUUID();
    await tx`INSERT INTO platform_events(id,organization_id,input,expires_at,closed_at)
      VALUES (${event},${org},'{}',now()+interval '1 day',
        CASE WHEN ${scenario === 'closed'} THEN now() END)`;
    await tx`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,created_at,expires_at,revoked_at)
      VALUES (gen_random_uuid(),${agent},${event},${scenario},'["github:repo"]',
        ${scenario === 'other' ? 'github:fixture/other' : 'github:fixture/docs'},10,
        now()-${scenario === 'older' ? '2 hours' : '30 minutes'}::interval,
        now()+${scenario === 'expired' ? '-1 minute' : '1 day'}::interval,
        CASE WHEN ${scenario === 'revoked'} THEN now() END)`;
  }
}

async function verifyConnections() {
  const grants = await db`SELECT role,github_binding_id FROM platform_connections`;
  assert.equal(grants.length, 6);
  for (const grant of grants)
    assert.equal(grant.github_binding_id, grant.role === 'live' ? binding : null, grant.role);
  await assert.rejects(
    db`UPDATE platform_connections SET github_binding_id=${binding} WHERE role='older'`,
    { code: '23514' },
  );
  return { connections: grants.length, pinned: grants.filter((g) => g.github_binding_id).length };
}

async function insertRequest() {
  const start = now();
  const [row] =
    await db`INSERT INTO agent_requests(id,organization_id,input,state,idempotency_key,input_hash,setup_token_hash,setup_expires_at,deadline)
    VALUES (gen_random_uuid(),${org},'{}','completed','during','fixture','during',now(),now())
    RETURNING idempotency_key,key_digest`;
  const elapsed = now() - start;
  assert.equal(row.idempotency_key, null);
  assert.equal(row.key_digest, sha256(org + ':during'));
  return elapsed;
}

function span(samples, label) {
  assert.ok(samples.length >= 2, 'Insufficient samples for ' + label);
  return Math.round(samples.at(-1) - samples[0]);
}

// Start observing immediately. Await the original promises below to propagate errors.
async function measure() {
  const [{ relation, database }] = await db`SELECT 'agent_requests'::regclass::oid AS relation,
    oid AS database FROM pg_database WHERE datname=current_database()`;
  const start = now();
  let finished = false;
  let writer;
  const indexSamples = [];
  const blockedSamples = [];
  const upgrade = migrate(db)
    .then(() => now() - start)
    .finally(() => {
      finished = true;
    });
  const tasks = [Promise.allSettled([upgrade])];
  try {
    while (!finished) {
      const [sample] = await db`SELECT
        EXISTS (SELECT FROM pg_locks WHERE database=${database} AND relation=${relation} AND granted AND mode='AccessExclusiveLock') AS locked,
        EXISTS (SELECT FROM pg_locks WHERE database=${database} AND relation=${relation} AND NOT granted AND mode='RowExclusiveLock') AS blocked,
        EXISTS (SELECT FROM pg_stat_progress_create_index WHERE datid=${database} AND relid=${relation}) AS indexing`;
      const at = now();
      if (sample.indexing) indexSamples.push(at);
      if (sample.blocked) blockedSamples.push(at);
      if (sample.locked && !writer) {
        writer = insertRequest();
        tasks.push(Promise.allSettled([writer]));
      }
      await wait(5);
    }
    const migrationMs = await upgrade;
    assert.ok(writer, 'No exclusive lock observed');
    const insertMs = await writer;
    return {
      migrationMs: Math.round(migrationMs),
      insertMs: Math.round(insertMs),
      observedBlockedMs: span(blockedSamples, 'writer lock wait'),
      indexWindowMs: span(indexSamples, 'index activity'),
    };
  } finally {
    await Promise.all(tasks);
  }
}

// These tables first appear in 0043–0045. Seed only after measuring the upgrade.
async function seedNewTables() {
  await db.begin(async (tx) => {
    await tx`INSERT INTO platform_custom_roles(organization_id,name,read_activity)
      SELECT id,'Observer',true FROM organizations WHERE id<>${org}`;
    await tx`INSERT INTO platform_notifications(organization_id,topic,target_hash,delivery_id,expires_at,next_at)
      SELECT id,'executions',repeat('a',64),gen_random_uuid(),now()+interval '1 hour',now()
      FROM organizations WHERE id<>${org}`;
    await tx`WITH accounts AS (
      INSERT INTO platform_accounts(subject)
      SELECT 'fixture-' || i FROM generate_series(1,${workspaces}::int) i RETURNING id,subject
    ) INSERT INTO platform_registration_reviews(account_id,provider,marker,case_ref)
      SELECT id,'wallet','deleted:' || encode(sha256(convert_to(subject,'UTF8')),'hex'),
        'CASE-' || row_number() OVER () FROM accounts`;
  });
}

async function indexes() {
  return db`SELECT i.indexrelid AS oid, idx.relname AS name, tbl.relname AS relation,
      i.indisvalid AND i.indisready AS usable
    FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_class idx ON idx.oid=i.indexrelid
    JOIN pg_catalog.pg_class tbl ON tbl.oid=i.indrelid
    WHERE idx.relnamespace=${schema}::regnamespace
    ORDER BY idx.relname`;
}

// Progress samples can miss short builds. Report subsequent, warm rebuilds
// separately from the unmodified migration and its concurrent writer.
async function measureRebuilds(before) {
  const previous = new Set(before.map((index) => index.oid));
  const added = (await indexes()).filter((index) => !previous.has(index.oid));
  // Seven explicit indexes plus five created by primary and unique constraints.
  assert.equal(added.length, 12, 'Reassess the index inventory for migrations 0042–0046');
  const rows = new Map();
  const results = [];
  for (const { name, relation, usable } of added) {
    assert.ok(usable, 'Unusable index ' + name);
    if (!rows.has(relation)) {
      const [row] = await db`SELECT count(*)::int AS total FROM ${db(schema)}.${db(relation)}`;
      assert.ok(row.total >= workspaces, 'Insufficient fixture rows for ' + relation);
      rows.set(relation, row.total);
    }
    const start = now();
    await db`REINDEX INDEX ${db(schema)}.${db(name)}`;
    results.push({
      name,
      relation,
      rows: rows.get(relation),
      ms: Number((now() - start).toFixed(2)),
    });
  }
  return results;
}

let created = false;
try {
  await seed();
  created = true;
  const before = await indexes();
  const timings = await measure();
  await assertMigrationReady(db, globalThis.AbortSignal.timeout(5000));
  const [result] = await db`SELECT count(*)::int AS total,
    count(*) FILTER (WHERE idempotency_key=setup_token_hash AND organization_id=${org} AND
      key_digest=encode(sha256(convert_to(organization_id::text || ':' || idempotency_key,'UTF8')),'hex'))::int AS backfilled
    FROM agent_requests`;
  assert.deepEqual({ ...result }, { total: count + 1, backfilled: count });
  const connections = await verifyConnections();
  await seedNewTables();
  const rebuilds = await measureRebuilds(before);
  process.stdout.write(JSON.stringify({ ...result, ...connections, ...timings, rebuilds }) + '\n');
} finally {
  try {
    if (created) await db`DROP SCHEMA ${db(schema)} CASCADE`;
  } finally {
    await db.end();
  }
}
