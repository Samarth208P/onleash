import { generateKeyPairSync, randomUUID, randomBytes } from 'node:crypto';
import { it, expect, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectDatabase, createOrganization, migrate, sha256 } from '../src/database.js';
import { runAction } from '../src/services/actions/index.js';

const url = process.env.TEST_DATABASE_URL;
it.skipIf(!url)(
  'restricts manual reviews to the agent owner and resolves once without redispatch',
  async () => {
    const schema = 'test_' + randomUUID().replaceAll('-', '');
    const root = connectDatabase(url!);
    await root`CREATE SCHEMA ${root(schema)}`;
    const sql = connectDatabase(url!, schema);
    const app = buildApp({
      sql,
      signingKey: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString(),
      setupSecret: 's'.repeat(40),
      publicUrl: 'https://example.test',
    });
    const owner = randomBytes(32).toString('base64url'),
      other = randomBytes(32).toString('base64url');
    const agent = randomUUID(),
      connection = randomUUID(),
      event = randomUUID(),
      id = randomUUID(),
      unknown = randomUUID();
    const path = '/v1/platform/owner/action-reviews';
    const headers = (token: string) => ({ authorization: 'Bearer ' + token });
    const queue = (token = owner, suffix = '') =>
      app.inject({ url: path + suffix, headers: headers(token) });
    const metrics = async () =>
      (
        await app.inject({
          url: '/v1/platform/agents/' + agent + '/metrics?days=7',
          headers: headers(owner),
        })
      ).json().unresolved;
    const decision = (
      outcome: string,
      token = owner,
      target = id,
      evidence = 'Checked GitHub issue 42 and operation marker',
    ) =>
      app.inject({
        method: 'POST',
        url: path + '/' + target,
        headers: headers(token),
        payload: { outcome, evidence },
      });
    try {
      await migrate(sql);
      const org = await createOrganization(sql, 'Docs');
      for (const [actor, token] of [
        ['agent-owner', owner],
        ['workspace-owner', other],
      ] as const) {
        await sql`INSERT INTO platform_accounts(subject) VALUES (${actor})`;
        await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES (${sha256(token)},${actor},now()+interval '1 hour')`;
      }
      await sql`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${org.organization_id},'workspace-owner','owner')`;
      await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key) VALUES (${agent},'agent-owner','Scout','','','key')`;
      await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES (${event},${org.organization_id},'{}',now()+interval '1 hour')`;
      await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at)
    VALUES (${connection},${agent},${event},'docs','["github:comment"]','github:acme/docs',10,now()+interval '1 hour')`;
      for (const action of [id, unknown]) {
        await sql`INSERT INTO platform_actions(id,organization_id,agent_id,connection_id,token_hash,installation,idempotency_key,action,repo,issue,body,digest,state,policy_version,expires_at)
       VALUES (${action},${org.organization_id},${agent},${connection},'private-hash','123:11',${action},'github:comment','acme/docs',42,'Read me','digest',${action === id ? 'manual_review' : 'unknown'},1,now())`;
      }
      await sql`INSERT INTO platform_action_attempts(id,action_id,kind) VALUES (gen_random_uuid(),${id},'dispatch'),(gen_random_uuid(),${id},'reconcile')`;
      await sql`INSERT INTO platform_action_receipts(action_id,receipt) VALUES (${id},'{"id":99}')`;
      const originals = () =>
        sql`SELECT a.*,r.receipt FROM platform_actions a JOIN platform_action_receipts r ON r.action_id=a.id WHERE a.id=${id}`;
      const before = await originals();
      expect((await queue(other)).json().items).toEqual([]);
      expect((await queue(org.api_key)).statusCode).toBe(401);
      expect((await decision('confirmed', other)).statusCode).toBe(404);
      expect((await decision('confirmed', owner, unknown)).statusCode).toBe(409);
      expect((await decision('confirmed', owner, id, '  ')).statusCode).toBe(400);
      expect((await decision('retry')).statusCode).toBe(400);
      expect((await decision('inconclusive')).statusCode).toBe(200);
      const open = await queue();
      expect(open.body).not.toContain('private-hash');
      expect(open.json().items).toHaveLength(2);
      expect(open.json().items).toContainEqual(
        expect.objectContaining({
          id,
          repo: 'acme/docs',
          issue: 42,
          marker: '<!-- onleash:' + id + ' -->',
          attempts: expect.arrayContaining([
            expect.objectContaining({ kind: 'dispatch' }),
            expect.objectContaining({ kind: 'reconcile' }),
          ]),
          reviews: [
            expect.objectContaining({
              reviewer: 'agent-owner',
              outcome: 'inconclusive',
              created_at: expect.any(String),
            }),
          ],
        }),
      );
      const counts = async (token = owner) => (await queue(token, '?summary=true')).json();
      expect(await counts()).toEqual({ pending: 0, unresolved: 2 });
      expect(await counts(other)).toEqual({ pending: 0, unresolved: 0 });
      expect((await queue(org.api_key, '?summary=true')).statusCode).toBe(401);
      expect((await queue(owner, '?summary=true&closed=true')).statusCode).toBe(400);
      expect(await metrics()).toBe(2);
      const race = await Promise.all([decision('confirmed'), decision('not_found')]);
      expect(race.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      expect((await decision('inconclusive')).statusCode).toBe(409);
      expect((await queue()).json().items).toMatchObject([{ id: unknown }]);
      expect((await queue(owner, '?closed=true')).json().items).toMatchObject([
        {
          id,
          reviews: [
            { outcome: 'inconclusive' },
            { evidence: 'Checked GitHub issue 42 and operation marker' },
          ],
        },
      ]);
      expect(await counts()).toEqual({ pending: 0, unresolved: 1 });
      expect(await metrics()).toBe(1);
      // Allow a single UTC minute rollover while filling the independent bucket.
      let limited = false;
      for (let i = 0; i < 25; i++) {
        const response = await queue(owner, '?summary=true');
        if (response.statusCode === 429) {
          limited = true;
          break;
        }
        expect(response.statusCode).toBe(200);
      }
      expect(limited).toBe(true);
      expect((await queue(owner)).statusCode).toBe(200);
      expect(await originals()).toEqual(before);
      await expect(
        sql`UPDATE platform_action_reviews SET evidence='rewritten'`,
      ).rejects.toMatchObject({ code: '23514' });
      await expect(sql`DELETE FROM platform_action_reviews`).rejects.toMatchObject({
        code: '23514',
      });
      await sql`UPDATE platform_actions SET state='failed' WHERE id=${unknown}`;
      vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'true')
        .stubEnv('ONLEASH_GITHUB_APP_ID', '123')
        .stubEnv('ONLEASH_GITHUB_PRIVATE_KEY', 'never used');
      vi.stubGlobal('fetch', vi.fn());
      expect(await runAction(sql)).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      await app.close();
      await sql.end();
      await root`DROP SCHEMA ${root(schema)} CASCADE`;
      await root.end();
    }
  },
);
