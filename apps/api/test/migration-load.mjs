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
assert.equal(migrations.at(-1).version, 45, 'Reassess the load fixture for the new migration');
const schema = 'migration_load_' + randomUUID().replaceAll('-', '');
const db = connectDatabase(url.href, schema);
const org = randomUUID();
const count = 50000;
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
    await tx`INSERT INTO agent_requests(id,organization_id,input,state,idempotency_key,input_hash,setup_token_hash,setup_expires_at,deadline)
      SELECT gen_random_uuid(),${org},'{}','completed',i::text,'fixture',i::text,now(),now()
      FROM generate_series(1,${count}::int) i`;
  });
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

let created = false;
try {
  await seed();
  created = true;
  const timings = await measure();
  await assertMigrationReady(db, globalThis.AbortSignal.timeout(5000));
  const [result] = await db`SELECT count(*)::int AS total,
    count(*) FILTER (WHERE idempotency_key=setup_token_hash AND organization_id=${org} AND
      key_digest=encode(sha256(convert_to(organization_id::text || ':' || idempotency_key,'UTF8')),'hex'))::int AS backfilled
    FROM agent_requests`;
  assert.deepEqual({ ...result }, { total: count + 1, backfilled: count });
  process.stdout.write(JSON.stringify({ ...result, ...timings }) + '\n');
} finally {
  try {
    if (created) await db`DROP SCHEMA ${db(schema)} CASCADE`;
  } finally {
    await db.end();
  }
}
