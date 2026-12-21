import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectDatabase, createOrganization, migrate, sha256 } from '../src/database.js';

const url = process.env.TEST_DATABASE_URL;
const start = '2026-12-01T00:00:00.000Z';
const end = '2026-12-02T00:00:00.000Z';

it.skipIf(!url)(
  'reconciles 120 jobs across two workspaces, including retries and incomplete timing',
  async () => {
    const schema = 'metrics_' + randomUUID().replaceAll('-', '');
    const sql = connectDatabase(url!, schema);
    const app = buildApp({
      sql,
      publicUrl: 'https://example.org',
      setupSecret: randomBytes(32).toString('hex'),
      signingKey: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString(),
    });
    async function register() {
      const owner = randomUUID(),
        agent = randomUUID(),
        token = randomBytes(32).toString('base64url');
      await sql`INSERT INTO platform_accounts(subject) VALUES (${owner})`;
      await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES (${sha256(token)},${owner},now()+interval '1 hour')`;
      await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key,managed) VALUES (${agent},${owner},'Scout','','',${agent},true)`;
      return { agent, token };
    }
    async function seed(org: string, agent: string, first: number, last: number) {
      const event = randomUUID(),
        connection = randomUUID();
      await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES (${event},${org},'{"name":"Research","roles":[]}',now()+interval '1 hour')`;
      await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at) VALUES (${connection},${agent},${event},'reader','["research:run"]','github:example/demo',100,now()+interval '1 hour')`;
      // Keep decision and execution clocks independent. Decision 121 never starts work.
      await sql`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason,created_at)
      SELECT gen_random_uuid(),${connection},i::text,'fixture','research:run','github:example/demo',i<>121,
        CASE WHEN i=121 THEN 'denied' ELSE 'allowed' END,'2026-12-01T00:00:00Z'
      FROM generate_series(${first}::int,${last}::int) i`;
      await sql`WITH samples AS (
      SELECT id,idempotency_key::int AS i FROM platform_decisions WHERE connection_id=${connection} AND allowed
    ), times AS (
      SELECT *,CASE WHEN i=1 THEN '2026-12-01T00:00:00Z'::timestamptz
                    WHEN i=120 THEN '2026-12-02T00:00:00Z'::timestamptz
                    WHEN i NOT IN (117,118,119) THEN '2026-12-01T12:00:00Z'::timestamptz END AS finish
      FROM samples
    )
    INSERT INTO platform_jobs(id,organization_id,agent_id,connection_id,decision_id,token_hash,idempotency_key,repo,
      state,attempts,expires_at,started_at,finished_at)
    SELECT gen_random_uuid(),${org},${agent},${connection},id,'fixture',i::text,'example/demo',
      CASE WHEN i=119 THEN 'queued' WHEN i BETWEEN 111 AND 115 OR i=118 THEN 'cancelled'
        WHEN i BETWEEN 101 AND 110 OR i=117 THEN 'failed' ELSE 'succeeded' END,
      CASE WHEN i=119 THEN 0 WHEN i=60 THEN 3 ELSE 1 END,now()+interval '1 hour',
      CASE WHEN i<>116 THEN finish-i*interval '1 millisecond' END,finish FROM times`;
      return connection;
    }
    async function metrics(agent: string, token: string, from = start, to = end, status = 200) {
      const response = await app.inject({
        method: 'GET',
        url: '/v1/platform/agents/' + agent + '/metrics?from=' + from + '&to=' + to,
        headers: { authorization: 'Bearer ' + token },
      });
      expect(response.statusCode, response.body).toBe(status);
      return response.json();
    }
    try {
      await sql`CREATE SCHEMA ${sql(schema)}`;
      await migrate(sql);
      const [east, west, main, other] = await Promise.all([
        createOrganization(sql, 'East'),
        createOrganization(sql, 'West'),
        register(),
        register(),
      ]);
      const [, second] = await Promise.all([
        seed(east.organization_id, main.agent, 1, 60),
        seed(west.organization_id, main.agent, 61, 121),
        seed(west.organization_id, other.agent, 101, 101),
      ]);
      const read = () => metrics(main.agent, main.token);
      const report = await read();
      expect(report).toMatchObject({
        from: start,
        to: end,
        active_connections: 2,
        allowed: 120,
        denied: 1,
        succeeded: 101,
        success_evidence: {
          policy_matched: 101,
          policy_unknown: 0,
          proof_present: 0,
          proof_unknown: 101,
        },
        failed: 10,
        cancelled: 5,
        undated_jobs: 2,
        timed_count: 110,
        approval_count: 0,
        approval_p50_ms: null,
        approval_p95_ms: null,
        failure_counts: { github: 0, research: 10, unavailable: 0, mismatch: 0 },
        success_rate: 101 / 111,
        p50_ms: 55.5,
      });
      expect(report.p95_ms).toBeCloseTo(104.55, 6);
      expect(await metrics(other.agent, other.token)).toMatchObject({
        active_connections: 1,
        allowed: 1,
        denied: 0,
        succeeded: 0,
        failed: 1,
        p50_ms: 101,
        p95_ms: 101,
      });
      await metrics(main.agent, other.token, start, end, 404);
      await metrics(other.agent, main.token, start, end, 404);
      expect(await metrics(main.agent, main.token, end, '2026-12-03T00:00:00.000Z')).toMatchObject({
        allowed: 0,
        denied: 0,
        succeeded: 1,
        timed_count: 1,
        p50_ms: 120,
        undated_jobs: 2,
      });

      // Replay a queued job through the real state trigger, pinning the first start and final
      // finish for a deterministic historical interval. Retry must preserve the first start.
      const [job] =
        await sql`UPDATE platform_jobs SET state='running',attempts=1 WHERE connection_id=${second} AND state='queued' RETURNING id`;
      await sql`UPDATE platform_jobs SET state='queued',started_at='2026-12-01T12:00:00Z' WHERE id=${job!.id}`;
      await sql`UPDATE platform_jobs SET state='running',attempts=2 WHERE id=${job!.id}`;
      expect(await read()).toEqual(report);
      await sql`UPDATE platform_jobs SET state='succeeded' WHERE id=${job!.id}`;
      await sql`UPDATE platform_jobs SET finished_at='2026-12-01T12:00:01Z' WHERE id=${job!.id}`;
      expect(await read()).toMatchObject({
        succeeded: 102,
        failed: 10,
        cancelled: 5,
        allowed: 120,
        timed_count: 111,
        p50_ms: 56,
        p95_ms: 105.5,
        success_rate: 102 / 112,
      });
      // Simulate delayed approval, then two claims of the same logical operation.
      const action = randomUUID();
      await sql`INSERT INTO platform_actions(id,agent_id,organization_id,connection_id,token_hash,installation,idempotency_key,action,repo,issue,body,digest,state,created_at,expires_at,policy_version)
        VALUES (${action},${main.agent},${west.organization_id},${second},'fixture','123:11','fixture','github:comment','example/demo',1,'sensitive','digest','failed','2026-11-30T23:59:58Z','2026-12-01T00:03:00Z',1)`;
      await sql`UPDATE platform_action_transitions SET created_at='2026-12-02T00:00:01Z'
        WHERE action_id=${action} AND state='failed'`;
      await sql`INSERT INTO platform_action_transitions(action_id,state,created_at) VALUES
        (${action},'approved','2026-12-01T00:00:00Z'),(${action},'running','2026-12-01T00:00:03Z'),
        (${action},'approved','2026-12-01T00:00:04Z'),(${action},'running','2026-12-01T00:00:05Z')`;
      await sql`UPDATE platform_jobs SET result='{"detail":{"reason":"summary_differs_from_source"}}'
        WHERE connection_id=${second} AND idempotency_key='101'`;
      await sql`UPDATE platform_jobs SET error='research_unavailable'
        WHERE connection_id=${second} AND idempotency_key='102'`;
      expect(await read()).toMatchObject({
        approval_count: 1,
        approval_p50_ms: 2000,
        approval_p95_ms: 2000,
        failure_counts: { github: 0, research: 8, unavailable: 1, mismatch: 1 },
      });
      const isolated = await metrics(main.agent, main.token, end, '2026-12-02T00:00:02.000Z');
      expect(isolated).toMatchObject({
        approval_count: 0,
        success_evidence: {
          policy_matched: 1,
          policy_unknown: 0,
          proof_present: 0,
          proof_unknown: 1,
        },
        timed_count: 2,
        p50_ms: (86398000 + 120) / 2,
        failure_counts: { github: 1 },
      });
      expect(JSON.stringify(isolated)).not.toContain('sensitive');
      // No approval or receipt can be inferred from a historical verified state alone.
      const missing = randomUUID();
      await sql`INSERT INTO platform_actions(id,agent_id,organization_id,connection_id,token_hash,installation,idempotency_key,action,repo,issue,body,digest,state,created_at,expires_at,policy_version)
        VALUES (${missing},${main.agent},${west.organization_id},${second},'fixture','123:11','missing','github:comment','example/demo',1,'sensitive','digest','verified','2026-12-01T12:00:00Z','2026-12-01T12:03:00Z',1)`;
      await sql`UPDATE platform_action_transitions SET created_at='2026-12-01T12:00:02Z' WHERE action_id=${missing}`;
      expect((await read()).success_evidence).toEqual({
        policy_matched: 102,
        policy_unknown: 1,
        proof_present: 0,
        proof_unknown: 103,
      });
      await sql`INSERT INTO platform_action_transitions(action_id,state,created_at) VALUES
        (${missing},'approved','2026-12-01T12:00:00Z'),(${missing},'running','2026-12-01T12:00:01Z')`;
      await sql`INSERT INTO platform_action_receipts(action_id,receipt,created_at) VALUES (${missing},'{"id":41,"url":"https://github.com/example/demo/issues/1#issuecomment-41"}','2026-12-02T00:00:03Z')`;
      expect(await read()).toMatchObject({
        verified_github: 0,
        success_evidence: {
          policy_matched: 103,
          policy_unknown: 0,
          proof_present: 1,
          proof_unknown: 102,
        },
      });
    } finally {
      await app.close();
      await sql`DROP SCHEMA IF EXISTS ${sql(schema)} CASCADE`;
      await sql.end();
    }
  },
);
