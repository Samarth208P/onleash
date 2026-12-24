import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import process from 'node:process';

// Supplied on stdin by tenant-drill.mjs, relative to the image working directory.
const [phase, start, expectedLedger] = process.argv.slice(2);
assert.equal(process.argv[1], '-');
const { connectDatabase, bundledMigrations, migrate, sha256 } =
  await import('./apps/api/dist/database.js');
const { buildApp } = await import('./apps/api/dist/app.js');
const password = process.env.POSTGRES_PASSWORD;
assert.match(password, /^[a-f0-9]{64}$/);
const upgrade = phase === 'upgrade';
const sql = connectDatabase(
  'postgres://' +
    (upgrade ? 'postgres' : 'reader') +
    ':' +
    (upgrade ? password : sha256(password)) +
    '@127.0.0.1:5432/postgres',
);
const token = 'X'.repeat(43);
const snapshot = async () => sql`
 SELECT (SELECT jsonb_agg(a ORDER BY id) FROM platform_agents a) agents,
 (SELECT jsonb_agg(c ORDER BY id) FROM platform_connections c) grants,
 (SELECT jsonb_agg(d ORDER BY id) FROM platform_decisions d) decisions,
 (SELECT jsonb_agg(p ORDER BY id) FROM platform_actions p) actions,
 (SELECT jsonb_agg(j ORDER BY id) FROM platform_jobs j) jobs,
 (SELECT jsonb_agg(t ORDER BY id) FROM platform_action_transitions t) transitions,
 (SELECT jsonb_agg(r ORDER BY action_id) FROM platform_action_receipts r) receipts,
 -- Older ledgers lack retry and completion fields. Add only missing
 -- defaults so a retry, acknowledgement or expiry still fails the drill.
 (SELECT jsonb_agg(jsonb_build_object('delivered_at',NULL,'content_expired_at',NULL,
   'retried_at',NULL,'retry_attempt',NULL,'retry_expires_at',NULL)
   || to_jsonb(b) ORDER BY id) FROM outbox b) deliveries,
 (SELECT jsonb_agg(o ORDER BY organization_id) FROM platform_organization_owners o) owners,
 (SELECT count(*) FROM platform_action_attempts) attempts`;
try {
  if (upgrade) {
    const checksums = bundledMigrations().map((migration) => migration.checksum);
    assert.equal(
      sha256(JSON.stringify(checksums)),
      expectedLedger,
      'Candidate ledger differs from checkout',
    );
    await sql.begin(async (tx) => {
      await tx`CREATE TABLE leash_migrations(version integer PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz DEFAULT now())`;
      for (const m of bundledMigrations().slice(0, Number(start))) {
        await tx.unsafe(m.migration);
        await tx`INSERT INTO leash_migrations(version,checksum) VALUES (${m.version},${m.checksum})`;
      }
      const org = randomUUID(),
        agent = randomUUID(),
        event = randomUUID(),
        connection = randomUUID(),
        decision = randomUUID(),
        action = randomUUID(),
        request = randomUUID(),
        run = randomUUID();
      await tx`INSERT INTO organizations(id,name,api_key_hash) VALUES (${org},'Fixture','unused')`;
      await tx`INSERT INTO platform_accounts(subject) VALUES ('fixture')`;
      await tx`INSERT INTO platform_organization_owners(owner,organization_id) VALUES ('fixture',${org})`;
      if (Number(start) >= 12)
        await tx`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${org},'fixture','owner')`;
      await tx`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES (${sha256(token)},'fixture',now()+interval '1 hour')`;
      await tx`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key) VALUES (${agent},'fixture','Demo','','','fixture')`;
      await tx`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES (${event},${org},'{}',now()+interval '1 hour')`;
      await tx`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at) VALUES (${connection},${agent},${event},'reader','[]','demo',3,now()+interval '1 hour')`;
      await tx`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason) VALUES (${decision},${connection},'k','h','research:run','demo',true,'allowed')`;
      await tx`INSERT INTO platform_jobs(id,organization_id,agent_id,connection_id,decision_id,token_hash,idempotency_key,repo,state,expires_at)
 VALUES (gen_random_uuid(),${org},${agent},${connection},${decision},'token','job','example/demo','queued',now()+interval '1 hour')`;
      await tx`INSERT INTO platform_actions(id,organization_id,agent_id,connection_id,token_hash,installation,idempotency_key,action,repo,digest,state,expires_at,policy_version)
 VALUES (${action},${org},${agent},${connection},'token','fixture','proof','github:repo','example/demo','digest','verified',now()+interval '1 hour',1),
 (gen_random_uuid(),${org},${agent},${connection},'token','fixture','pending','github:comment','example/demo','waiting','approved',now()+interval '1 hour',1)`;
      await tx`INSERT INTO platform_action_receipts(action_id,receipt) VALUES (${action},'{"id":42}')`;
      await tx`INSERT INTO agent_requests(id,organization_id,input,state,idempotency_key,input_hash,setup_token_hash,setup_expires_at,deadline)
 VALUES (${request},${org},'{}','completed','fixture','input','setup',now(),now())`;
      await tx`INSERT INTO check_runs(id,request_id,checks,idempotency_key,input_hash,state) VALUES (${run},${request},'[]','k','h','completed')`;
      await tx`UPDATE agent_requests SET latest_run_id=${run} WHERE id=${request}`;
      await tx`INSERT INTO outbox(id,request_id,run_id,url,envelope) VALUES (gen_random_uuid(),${request},${run},'https://fixture.invalid','{}')`;
    });
    const before = await snapshot();
    await migrate(sql);
    await migrate(sql);
    const after = await snapshot();
    for (const name of Object.keys(before[0])) {
      assert.equal(
        sha256(JSON.stringify(after[0][name])),
        sha256(JSON.stringify(before[0][name])),
        'Upgrade changed ' + name,
      );
    }
    await sql.unsafe("CREATE ROLE reader LOGIN PASSWORD '" + sha256(password) + "'");
    await sql`GRANT SELECT ON ALL TABLES IN SCHEMA public TO reader`;
    await sql`GRANT INSERT,UPDATE ON rate_buckets TO reader`;
  } else {
    const app = buildApp({
      sql,
      publicUrl: 'https://example.org',
      setupSecret: password,
      signingKey: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString(),
    });
    try {
      const get = (path) =>
        app.inject({ method: 'GET', url: path, headers: { authorization: 'Bearer ' + token } });
      assert.equal((await get('/ready')).statusCode, phase === 'incompatible' ? 503 : 200);
      if (phase !== 'incompatible') {
        const [row] = await sql`SELECT organization_id FROM platform_organization_owners`;
        assert.deepEqual((await get('/v1/platform/organizations')).json().items, [
          { organization_id: row.organization_id, name: 'Fixture', role: 'owner' },
        ]);
        assert.equal((await get('/v1/platform/owner/connections')).json().items.length, 1);
        const [receipt] = await sql`SELECT action_id FROM platform_action_receipts`;
        assert.equal(
          (await get('/v1/platform/receipts/' + receipt.action_id)).json().receipt.id,
          42,
        );
      }
    } finally {
      await app.close();
    }
  }
  process.stdout.write(sha256(JSON.stringify(await snapshot())));
} finally {
  await sql.end();
}
