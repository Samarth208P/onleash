import { generateKeyPairSync, randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import {
  connectDatabase,
  createOrganization,
  migrate,
  sha256,
  type Database,
} from '../src/database.js';
import { executeGithub, TransientGithubError } from '../src/services/actions/github.js';
import { proposal as sdkProposal } from '../../../packages/sdk/src/index.js';
import { proposal, registerActions, runAction } from '../src/services/actions/index.js';

const agent = randomUUID(),
  event = randomUUID(),
  connection_id = randomUUID(),
  access_token = 'a'.repeat(43);
const comment = {
  connection_id,
  access_token,
  action: 'github:comment',
  repo: 'acme/docs',
  issue: 42,
  body: 'Setup needs Node 22',
};
it('denies untyped operations, malformed targets and body smuggling on reads', () => {
  expect(proposal.safeParse(comment).success).toBe(true);
  for (const patch of [
    { action: 'github:delete' },
    { repo: 'acme/..' },
    { action: 'github:issue' },
    { issue: 0 },
    { body: ' ' },
  ])
    expect(proposal.safeParse({ ...comment, ...patch }).success).toBe(false);
});
it('agrees with the SDK on proposal fields and UTF-8 text near the request budget', () => {
  for (const [body, repo, valid] of [
    ['文'.repeat(10000), 'acme/docs', true],
    ['文'.repeat(10001), 'acme/docs', false],
    ['x', 'acme/..', false],
    ['x\u0000', 'acme/docs', false],
    [' ', 'acme/docs', false],
  ] as const) {
    const input = { action: comment.action, issue: 42, body, repo };
    expect(sdkProposal.safeParse(input).success).toBe(valid);
    expect(proposal.safeParse({ ...input, connection_id, access_token }).success).toBe(valid);
    if (valid)
      expect(
        Buffer.byteLength(JSON.stringify({ ...input, connection_id, access_token })),
      ).toBeLessThan(32768);
  }
});
const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('Action review and recovery', () => {
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  let admin: Database, sql: Database;
  const app = Fastify();
  const post = (path: string, payload: object, key = randomUUID(), authorization = 'owner') =>
    app.inject({
      method: 'POST',
      url: '/v1/platform/actions' + path,
      headers: { authorization, 'idempotency-key': key },
      payload,
    });
  beforeAll(async () => {
    admin = connectDatabase(url!);
    await admin`CREATE SCHEMA ${admin(schema)}`;
    sql = connectDatabase(url!, schema);
    await migrate(sql);
    const { organization_id: org } = await createOrganization(sql, 'Docs');
    vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'true')
      .stubEnv('ONLEASH_GITHUB_ORGANIZATION_ID', org)
      .stubEnv('ONLEASH_GITHUB_INSTALLATION_ID', '11')
      .stubEnv('ONLEASH_GITHUB_APP_ID', '123')
      .stubEnv(
        'ONLEASH_GITHUB_PRIVATE_KEY',
        generateKeyPairSync('rsa', { modulusLength: 2048 })
          .privateKey.export({ format: 'pem', type: 'pkcs8' })
          .toString(),
      );
    await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key) VALUES(${agent},'owner','Scout','','','key')`;
    await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES(${event},${org},'{}',now()+interval '1 hour')`;
    await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at) VALUES(${connection_id},${agent},${event},'docs','["github:comment"]','github:acme/docs',1,now()+interval '1 hour')`;
    await sql`INSERT INTO platform_tokens(token_hash,connection_id,expires_at) VALUES(${sha256(access_token)},${connection_id},now()+interval '1 hour')`;
    registerActions(app, sql, {
      owner: async (header) => header!,
      integration: async () => org,
      organization: async () => org,
    });
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await app.close();
    await sql.end();
    await admin`DROP SCHEMA IF EXISTS ${admin(schema)} CASCADE`;
    await admin.end();
  });
  it('distinguishes interrupted reads, oversize bodies and ambiguous recovery', async () => {
    const target = {
      id: randomUUID(),
      repo: 'acme/docs',
      action: 'github:comment' as const,
      body: 'ok',
      issue: 42,
    };
    const beforePost = vi.fn(async () => true);
    try {
      vi.stubGlobal(
        'fetch',
        async () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.error(Error('interrupted'));
              },
            }),
          ),
      );
      await expect(executeGithub(target, false, beforePost)).rejects.toBeInstanceOf(
        TransientGithubError,
      );
      vi.stubGlobal('fetch', async () => new Response('x'.repeat(8 * 1024 * 1024 + 1)));
      await expect(executeGithub(target, false, beforePost)).rejects.toThrow('too large');
      vi.stubGlobal('fetch', async (url: string) => {
        if (url.endsWith('/access_tokens')) return Response.json({ token: 'fixture' });
        if (url.endsWith('/docs'))
          return Response.json({ id: 1, full_name: target.repo, description: null });
        if (url.endsWith('/42')) return Response.json({ id: 1, number: 42, title: 'Docs' });
        const first = url.endsWith('&page=1');
        return Response.json(
          [
            {
              id: first ? 10 : 11,
              issue_url: 'https://api.github.com/repos/acme/docs/issues/42',
              performed_via_github_app: { id: 123 },
              body: 'ok\n\n<!-- onleash:' + target.id + ' -->',
            },
          ],
          { headers: first ? { link: '<https://api.github.com/next>; rel="next"' } : {} },
        );
      });
      await expect(executeGithub(target, true, beforePost)).rejects.toThrow('Outcome unresolved');
      expect(beforePost).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('keeps pending decisions visible ahead of a full page of newer outcomes', async () => {
    const request = (await post('', comment)).json();
    await sql`INSERT INTO platform_actions(id,agent_id,organization_id,connection_id,token_hash,installation,idempotency_key,action,repo,digest,state,expires_at,policy_version)
 SELECT gen_random_uuid(),agent_id,organization_id,connection_id,token_hash,installation,i::text,'github:repo',repo,digest,'failed',expires_at,policy_version
 FROM platform_actions CROSS JOIN generate_series(1,101) i WHERE id=${request.id}`;
    const inbox = await app.inject({
      method: 'GET',
      url: '/v1/platform/actions',
      headers: { authorization: 'owner' },
    });
    expect(inbox.json().items[0].id).toBe(request.id);
    await sql`INSERT INTO platform_actions(id,agent_id,organization_id,connection_id,token_hash,installation,idempotency_key,action,repo,digest,state,expires_at,policy_version)
    SELECT gen_random_uuid(),agent_id,organization_id,connection_id,token_hash,installation,'page-'||i,'github:comment',repo,digest,'pending',expires_at,policy_version
    FROM platform_actions CROSS JOIN generate_series(1,101) i WHERE id=${request.id}`;
    const page = async (query: string) =>
      (
        await app.inject({
          method: 'GET',
          url: '/v1/platform/actions?' + query,
          headers: { authorization: 'owner' },
        })
      ).json();
    const first = await page('status=pending');
    expect(first.pending_count).toBe(102);
    await sql`UPDATE platform_actions SET state='cancelled' WHERE id=${first.items[99].id}`;
    const second = await page('status=pending&cursor=' + first.next_cursor);
    expect(second.items).toHaveLength(2);
    expect(second.next_cursor).toBeNull();
    expect((await page('ids=' + request.id)).items[0].id).toBe(request.id);
    await sql`UPDATE platform_actions SET state='cancelled' WHERE idempotency_key LIKE 'page-%'`;
    await post('/' + request.id + '/decision', { digest: request.digest, decision: 'reject' });
  });
  it('exchanges each owner code once and isolates MCP status and revocation', async () => {
    const base = '/v1/platform';
    const pair = async () => {
      const { code } = (
        await app.inject({
          method: 'POST',
          url: base + '/owner/connections/' + connection_id + '/mcp-pair',
          headers: { authorization: 'owner' },
        })
      ).json();
      const exchange = () =>
        app.inject({ method: 'POST', url: base + '/mcp/exchange', payload: { code } });
      const answers = await Promise.all([exchange(), exchange()]);
      expect(answers.map((r) => r.statusCode).sort()).toEqual([200, 403]);
      return answers.find((r) => r.statusCode === 200)!.json().access_token;
    };
    const first = await pair(),
      other = await pair();
    const headers = { authorization: 'Bearer ' + first, 'idempotency-key': randomUUID() };
    const action = await app.inject({
      method: 'POST',
      url: base + '/mcp/actions',
      headers,
      payload: { ...comment, access_token: first },
    });
    expect(action.statusCode, action.body).toBe(202);
    const { id, digest } = action.json();
    const status = (token: string) =>
      app.inject({
        method: 'GET',
        url: base + '/mcp/actions/' + id,
        headers: { authorization: 'Bearer ' + token },
      });
    expect((await status(first)).statusCode).toBe(200);
    expect((await status(other)).statusCode).toBe(404);
    await app.inject({ method: 'POST', url: base + '/mcp/revoke', headers });
    expect((await status(first)).statusCode).toBe(404);
    await post('/' + id + '/decision', { digest, decision: 'reject' });
  });
  it('checks scope and digest, serializes approvals and reconciles a lost response once', async () => {
    const key = randomUUID();
    expect((await post('', { ...comment, repo: 'acme/other' })).statusCode).toBe(403);
    const first = await post('', comment, key);
    expect(first.statusCode, first.body).toBe(202);
    const { id, digest } = first.json();
    expect((await post('', comment, key)).json().id).toBe(id);
    expect((await post('', { ...comment, body: 'changed' }, key)).statusCode).toBe(409);
    const path = '/' + id + '/decision',
      approve = { decision: 'approve', digest };
    expect((await post(path, approve, randomUUID(), 'other')).statusCode).toBe(404);
    expect((await post(path, { ...approve, digest: '0'.repeat(64) })).statusCode).toBe(409);
    expect(
      (await Promise.all([post(path, approve), post(path, approve)]))
        .map((r) => r.statusCode)
        .sort(),
    ).toEqual([200, 409]);
    let writes = 0;
    const record = {
      id: 45,
      issue_url: 'https://api.github.com/repos/acme/docs/issues/42',
      performed_via_github_app: { id: 123 },
      body: '',
    };
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url.endsWith('/access_tokens')) return Response.json({ token: 'scoped' });
      if (url.endsWith('/docs'))
        return Response.json({ id: 1, full_name: 'acme/docs', description: null });
      if (url.endsWith('/issues/42')) return Response.json({ id: 2, number: 42, title: 'docs' });
      if (url.endsWith('/comments')) {
        writes++;
        record.body = JSON.parse(String(init.body)).body;
        throw Error('lost response');
      }
      if (url.endsWith('&page=1'))
        return Response.json([], {
          headers: { link: '<https://api.github.com/next>; rel="next"' },
        });
      return Response.json(url.includes('?') ? [record] : record);
    });
    const second = (await post('', comment)).json();
    await post('/' + second.id + '/decision', { ...approve, digest: second.digest });
    const state = async () =>
      (await app.inject({ method: 'GET', url: '/v1/platform/actions/' + id })).json();
    await runAction(sql);
    expect((await state()).state).toBe('unknown');
    await runAction(sql);
    await runAction(sql);
    expect((await state()).receipt.id).toBe(45);
    expect(writes).toBe(1);
    expect((await sql`SELECT used_calls FROM platform_connections`)[0]?.used_calls).toBe(1);
  });
  it('allows only exact granted reads and stops expired tokens before dispatch', async () => {
    await sql`UPDATE platform_connections SET max_calls=8, permissions='["github:repo","github:issue"]'`;
    expect((await post('', comment)).statusCode).toBe(403);
    const repo = { action: 'github:repo', repo: comment.repo, connection_id, access_token };
    const issue = { ...repo, action: 'github:issue', issue: 42 };
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith('/access_tokens')) return Response.json({ token: 'read' });
      if (url.endsWith('/docs'))
        return Response.json({ id: 1, full_name: repo.repo, description: 'Docs' });
      return Response.json({ id: 2, number: 42, title: 'Test' });
    });
    vi.stubGlobal('fetch', fetch);
    for (const read of [repo, issue]) {
      const { id, state } = (await post('', read)).json();
      expect(state).toBe('approved');
      await runAction(sql);
      expect((await sql`SELECT state FROM platform_actions WHERE id=${id}`)[0]?.state).toBe(
        'verified',
      );
    }
    const expired = (await post('', repo)).json();
    await sql`UPDATE platform_tokens SET expires_at=now() WHERE token_hash=${sha256(access_token)}`;
    await runAction(sql);
    expect((await sql`SELECT state FROM platform_actions WHERE id=${expired.id}`)[0]?.state).toBe(
      'cancelled',
    );
    expect(fetch).toHaveBeenCalledTimes(5);
    await sql`UPDATE platform_tokens SET expires_at=now()+interval '1 hour' WHERE token_hash=${sha256(access_token)}`;
    await sql`UPDATE platform_connections SET permissions='["github:comment"]'`;
  });
  it('persists safe retries, honors provider backoff and charges once across concurrent workers', async () => {
    await sql`UPDATE platform_connections SET max_calls=30, permissions='["github:repo"]'`;
    const read = { action: 'github:repo', repo: comment.repo, connection_id, access_token };
    const used = async () =>
      (await sql`SELECT used_calls FROM platform_connections`)[0]!.used_calls;
    const before = await used();
    const { id } = (await post('', read)).json();
    let count = 0;
    const provider = vi.fn(async (url: string) => {
      if (url.endsWith('/access_tokens')) return Response.json({ token: 'read' });
      if (++count === 1)
        return new Response(null, { status: 429, headers: { 'retry-after': '31' } });
      return Response.json({ id: 1, full_name: comment.repo, description: null });
    });
    vi.stubGlobal('fetch', provider);
    await runAction(sql);
    const [waiting] =
      await sql`SELECT state, lease_token,lease_until>now()+interval '25 seconds' AS deferred FROM platform_actions WHERE id=${id}`;
    expect(waiting).toMatchObject({ state: 'running', lease_token: null, deferred: true });
    expect(await runAction(sql)).toBe(false);
    await sql`UPDATE platform_actions SET lease_until=now() WHERE id=${id}`;
    await Promise.all([runAction(sql), runAction(sql)]);
    expect(count).toBe(2);
    expect((await sql`SELECT state FROM platform_actions WHERE id=${id}`)[0]?.state).toBe(
      'verified',
    );
    expect(await used()).toBe(before + 1);
    expect(await sql`SELECT id FROM platform_action_attempts WHERE action_id=${id}`).toHaveLength(
      2,
    );
  });
  it('bounds transient failures, rejects permanent errors and rechecks pause before retry', async () => {
    const read = { action: 'github:repo', repo: comment.repo, connection_id, access_token };
    await sql`UPDATE platform_connections SET max_calls=30, permissions='["github:repo"]'`;
    for (const status of [503, 404, 429, 502]) {
      const { id } = (await post('', read)).json();
      const provider = vi.fn(
        async () =>
          new Response(null, { status, headers: { 'retry-after': status === 429 ? '3600' : '1' } }),
      );
      vi.stubGlobal('fetch', provider);
      for (let i = 0; i < 4; i++) {
        await runAction(sql);
        if (status === 502) await sql`UPDATE platform_agents SET paused_at=now()`;
        await sql`UPDATE platform_actions SET lease_until=now() WHERE id=${id} AND state='running'`;
      }
      expect(provider).toHaveBeenCalledTimes(status === 503 ? 3 : 1);
      expect((await sql`SELECT state FROM platform_actions WHERE id=${id}`)[0]?.state).toBe(
        status === 502 ? 'cancelled' : 'failed',
      );
      await sql`UPDATE platform_agents SET paused_at=NULL`;
    }
    await sql`UPDATE platform_connections SET permissions='["github:comment"]'`;
  });
  it('never republishes after a rate-limited write or a lost worker lease', async () => {
    await sql`UPDATE platform_connections SET max_calls=30, permissions='["github:comment"]'`;
    for (const crash of [false, true]) {
      const { id, digest } = (await post('', comment)).json();
      await post('/' + id + '/decision', { decision: 'approve', digest });
      let writes = 0;
      const deferred = vi.fn();
      vi.stubGlobal('fetch', async (url: string) => {
        if (url.endsWith('/access_tokens')) return Response.json({ token: 'scoped' });
        if (url.endsWith('/docs'))
          return Response.json({ id: 1, full_name: comment.repo, description: null });
        if (url.endsWith('/issues/42')) return Response.json({ id: 2, number: 42, title: 'Docs' });
        if (url.endsWith('/comments')) {
          writes++;
          if (crash) {
            // Another worker takes over while the original provider call is in flight.
            await sql`UPDATE platform_actions SET lease_until=now() WHERE id=${id}`;
            await runAction(sql);
          }
          return new Response(null, { status: 429, headers: { 'retry-after': '30' } });
        }
        return Response.json([]);
      });
      await runAction(sql, deferred);
      if (!crash) {
        expect(deferred).toHaveBeenCalledWith(30000);
        expect(await runAction(sql)).toBe(false);
        await sql`UPDATE platform_actions SET lease_until=now() WHERE id=${id}`;
        await runAction(sql);
      }
      expect(writes).toBe(1);
      expect((await sql`SELECT state FROM platform_actions WHERE id=${id}`)[0]?.state).toBe(
        'manual_review',
      );
      expect(await sql`SELECT id FROM platform_action_attempts WHERE action_id=${id}`).toHaveLength(
        2,
      );
    }
  });
  it('limits open proposals per connection while allowing identical retries', async () => {
    await sql`UPDATE platform_connections SET max_calls=30, permissions='["github:comment"]'`;
    const key = randomUUID();
    const first = (await post('', comment, key)).json();
    const burst = await Promise.all(Array.from({ length: 21 }, () => post('', comment)));
    expect(burst.filter((r) => r.statusCode === 429)).toHaveLength(2);
    expect((await post('', comment, key)).json().id).toBe(first.id);
    await sql`UPDATE platform_actions SET state='cancelled' WHERE state='pending'`;
  });
  it('stops approved work on pause and revocation', async () => {
    await sql`UPDATE platform_connections SET max_calls=30`;
    for (const pause of [true, false]) {
      const { id, digest } = (await post('', comment)).json();
      await post('/' + id + '/decision', { decision: 'approve', digest });
      if (pause) await sql`UPDATE platform_agents SET paused_at=now()`;
      else await sql`UPDATE platform_connections SET revoked_at=now()`;
      await runAction(sql);
      expect((await sql`SELECT state FROM platform_actions WHERE id=${id}`)[0]?.state).toBe(
        'cancelled',
      );
      await sql`UPDATE platform_agents SET paused_at=NULL`;
    }
  });
});
