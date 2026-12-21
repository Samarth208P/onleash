import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectDatabase, createOrganization, migrate, sha256 } from '../src/database.js';

const url = process.env.TEST_DATABASE_URL;
const range = '?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z';

it.skipIf(!url)(
  'keeps private decision and job data out of logs, analytics, exports and errors',
  async ({ onTestFinished }) => {
    const schema = 'redaction_' + randomUUID().replaceAll('-', '');
    const sql = connectDatabase(url!, schema);
    const app = buildApp({
      sql,
      publicUrl: 'https://example.org',
      setupSecret: randomBytes(32).toString('hex'),
      signingKey: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString(),
    });
    onTestFinished(() => {
      vi.restoreAllMocks();
    });
    const info = vi.spyOn(app.log, 'info');
    const errors = vi.spyOn(app.log, 'error');

    async function fixture(name: string) {
      const marker = 'CANARY_' + name;
      const { organization_id: org } = await createOrganization(sql, marker);
      const owner = randomUUID(),
        token = (marker + randomBytes(32).toString('base64url')).slice(0, 43);
      const agent = randomUUID(),
        event = randomUUID(),
        connection = randomUUID(),
        decision = randomUUID();
      await sql`INSERT INTO platform_accounts(subject) VALUES (${owner})`;
      await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES (${sha256(token)},${owner},now()+interval '1 hour')`;
      await sql`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${org},${owner},'owner')`;
      await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key,managed) VALUES (${agent},${owner},${marker},'','',${agent},true)`;
      await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES (${event},${org},${sql.json({ name: marker, roles: [] })},now()+interval '1 hour')`;
      await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at) VALUES (${connection},${agent},${event},'reader','["research:run"]',${marker},10,now()+interval '1 hour')`;
      await sql`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason,created_at)
      VALUES (${decision},${connection},${marker},${marker},'research:run',${marker},true,${marker},'2026-12-01T12:00:00Z')`;
      await sql`INSERT INTO platform_jobs(id,organization_id,agent_id,connection_id,decision_id,token_hash,idempotency_key,repo,state,expires_at,finished_at,error,result)
      VALUES (gen_random_uuid(),${org},${agent},${connection},${decision},${sha256(token)},${marker},${marker},'failed',now(),'2026-12-01T12:01:00Z',${marker},${sql.json({ result: 'failed', method: 'repo_summary_readback', detail: { message: marker, reason: 'summary_differs_from_source', evaluation: { task: 'repo-summary-v1', evaluator: 'readback-v1', runtime: marker } } })})`;
      return { agent, token, decision, marker };
    }
    try {
      await sql`CREATE SCHEMA ${sql(schema)}`;
      await migrate(sql);
      const [a, b] = await Promise.all([fixture('alpha'), fixture('beta')]);
      let calls = 0;
      async function get(token: string, agent: string, path: string, expected: number) {
        const response = await app.inject({
          method: 'GET',
          url: '/v1/platform/agents/' + agent + '/' + path + range,
          headers: { authorization: 'Bearer ' + token, cookie: 'cookie=CANARY_cookie' },
        });
        calls++;
        expect(response.statusCode).toBe(expected);
        return response;
      }
      for (const [own, other] of [
        [a, b],
        [b, a],
      ] as const) {
        // Positive control. The owner can inspect private fields in the detailed activity view.
        const activity = await get(own.token, own.agent, 'activity', 200);
        expect(activity.json().items).toEqual([
          expect.objectContaining({ resource: own.marker, reason: own.marker }),
        ]);
        expect(activity.body).not.toContain(other.marker);
        for (const path of ['metrics', 'export', 'export-parts']) {
          const result = await get(own.token, own.agent, path, 200);
          expect(result.body).not.toContain('CANARY_');
          expect(result.body).not.toContain(other.decision);
          if (path === 'metrics')
            expect(result.json()).toMatchObject({
              allowed: 1,
              denied: 0,
              failed: 1,
              evaluations: [],
              failure_counts: { mismatch: 1 },
            });
          else if (path === 'export')
            expect(result.json().items).toEqual([
              {
                id: own.decision,
                allowed: true,
                action: 'research:run',
                created_at: '2026-12-01T12:00:00.000Z',
              },
            ]);
          else
            expect(result.json().parts).toEqual([{ last_id: own.decision, allowed: 1, denied: 0 }]);
          const denied = await get(other.token, own.agent, path, 404);
          expect(denied.body).not.toContain('CANARY_');
          expect(denied.body).not.toContain(own.decision);
        }
        const invalid = await get(own.token, 'CANARY_bad_id', 'export', 400);
        expect(invalid.body).not.toContain('CANARY_');
      }
      for (const field of ['task', 'evaluator', 'runtime']) {
        const evaluation = {
          task: 'repo-summary-v1',
          evaluator: 'readback-v1',
          runtime: '1.2.3',
          [field]: a.marker,
        };
        await sql`UPDATE platform_jobs SET result=jsonb_set(result,'{detail,evaluation}',${sql.json(evaluation)}) WHERE decision_id=${a.decision}`;
        const report = await get(a.token, a.agent, 'metrics', 200);
        expect(report.body).not.toContain('CANARY_');
        expect(report.json()).toMatchObject({ failed: 1, evaluations: [] });
      }
      await sql`UPDATE platform_jobs SET result=jsonb_set(result,'{detail,evaluation,runtime}','"unknown"'::jsonb) WHERE decision_id=${a.decision}`;
      expect((await get(a.token, a.agent, 'metrics', 200)).json().evaluations).toEqual([
        {
          task: 'repo-summary-v1',
          evaluator: 'readback-v1',
          runtime: 'unknown',
          passed: 0,
          failed: 1,
        },
      ]);
      expect(info).toHaveBeenCalledTimes(calls);
      const malformed = await app.inject({
        method: 'GET',
        url: '/participant/CANARY_bad_escape%ZZ',
      });
      expect(malformed.statusCode).toBe(400);
      expect(malformed.body).not.toContain('CANARY_');
      expect(malformed.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
      expect(malformed.json().request_id).toBe(malformed.headers['x-request-id']);
      expect(malformed.headers['cache-control']).toBe('no-store');
      expect(malformed.headers['referrer-policy']).toBe('no-referrer');
      const tooLong = await app.inject({
        method: 'GET',
        url: '/participant/CANARY_' + 'a'.repeat(150),
      });
      expect(tooLong.statusCode).toBe(414);
      expect(tooLong.body).not.toContain('CANARY_');
      const logs = JSON.stringify([info.mock.calls, errors.mock.calls]);
      expect(logs).not.toContain('CANARY_');
      for (const person of [a, b]) {
        expect(logs).not.toContain(person.agent);
        expect(logs).not.toContain(person.decision);
      }
    } finally {
      await app.close();
      await sql`DROP SCHEMA IF EXISTS ${sql(schema)} CASCADE`;
      await sql.end();
    }
  },
);
