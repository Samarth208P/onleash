import { fork } from 'node:child_process';
import { once } from 'node:events';
import { startBackgroundWorkers } from '../src/background.js';
import { dispatchCommand } from '../src/dispatch-command.js';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import {
  connectDatabase,
  createOrganization,
  migrate,
  sha256,
  type Database,
} from '../src/database.js';
import { executeGithub, TransientGithubError } from '../src/services/actions/github.js';
import { proposal as sdkProposal } from '../../../packages/sdk/src/index.js';
import {
  expirePendingActions,
  proposal,
  registerActions,
  runAction,
} from '../src/services/actions/index.js';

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
  let org: string;
  let otherWorkspace: string;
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
    ({ organization_id: org } = await createOrganization(sql, 'Docs'));
    await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,allow_issues,allow_comments) VALUES (${org},123,11,'acme/docs',1,true,true)`;
    vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'true')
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
      integration: async (header) => (header === 'other-workspace' ? otherWorkspace : org),
      organization: async () => org,
    });
  });
  beforeEach(async () => {
    await sql`TRUNCATE platform_github_budgets,platform_execution_usage`;
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await app.close();
    await sql.end();
    await admin`DROP SCHEMA IF EXISTS ${admin(schema)} CASCADE`;
    await admin.end();
  });
  it.each([
    { archived: true },
    { disabled: true },
    { has_issues: false },
    { full_name: 'acme/other' },
    { id: 99 },
  ])('rejects changed repository metadata before publishing %j', async (change) => {
    const target = {
      installation: '123:11:' + randomUUID() + ':1',
      id: randomUUID(),
      repo: 'acme/docs',
      action: 'github:comment' as const,
      body: 'test',
      issue: 42,
    };
    const beforePost = vi.fn(async () => true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith('/access_tokens')
          ? Response.json({ token: 'scoped' })
          : Response.json({
              id: 1,
              archived: false,
              disabled: false,
              has_issues: true,
              full_name: target.repo,
              description: null,
              ...change,
            }),
      ),
    );
    try {
      await expect(executeGithub(target, false, beforePost)).rejects.toThrow();
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(beforePost).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('distinguishes interrupted reads, oversize bodies and ambiguous recovery', async () => {
    const target = {
      installation: '123:11:' + randomUUID() + ':1',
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
          return Response.json({
            id: 1,
            archived: false,
            disabled: false,
            has_issues: true,
            full_name: target.repo,
            description: null,
          });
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
    SELECT gen_random_uuid(),agent_id,organization_id,connection_id,token_hash,installation,'page-'||i,'github:comment',repo,digest,'pending',expires_at-interval '1 minute',policy_version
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
    expect(first.items).toHaveLength(100);
    expect(
      first.items.every(
        (item: { expires_at: string }) =>
          Date.parse(item.expires_at) < Date.parse(request.expires_at),
      ),
    ).toBe(true);
    await sql`UPDATE platform_actions SET state='cancelled' WHERE id=${first.items[99].id}`;
    const second = await page('status=pending&cursor=' + first.next_cursor);
    expect(second.items).toHaveLength(2);
    expect(second.items[1].id).toBe(request.id);
    expect(new Set([...first.items, ...second.items].map((item) => item.id)).size).toBe(102);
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
    expect(action.json()).toMatchObject({ initiator: 'paired_mcp', max_calls: 1, used_calls: 0 });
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
  it('requires fresh approval for edited comment text and reconciles a lost response once', async () => {
    const key = randomUUID();
    expect((await post('', { ...comment, repo: 'acme/other' })).statusCode).toBe(403);
    const first = await post('', comment, key);
    expect(first.statusCode, first.body).toBe(202);
    expect(first.json()).toMatchObject({ initiator: 'integration', max_calls: 1, used_calls: 0 });
    const original = first.json();
    const originalPath = '/' + original.id + '/decision';
    expect((await post('', comment, key)).json().id).toBe(original.id);
    expect(
      (await post(originalPath, { decision: 'reject', digest: original.digest })).statusCode,
    ).toBe(200);
    const edited = { ...comment, body: comment.body + ' or newer.' };
    expect((await post('', edited, key)).statusCode).toBe(409);
    const revisionKey = randomUUID();
    const replacement = (await post('', edited, revisionKey)).json();
    expect(replacement).toMatchObject({
      state: 'pending',
      body: edited.body,
      issue: comment.issue,
      repo: comment.repo,
    });
    const { id, digest } = replacement;
    expect(id).not.toBe(original.id);
    expect(digest).not.toBe(original.digest);
    expect((await post('', edited, revisionKey)).json().id).toBe(id);
    const stale = { decision: 'approve', digest: original.digest };
    expect((await post(originalPath, stale)).statusCode).toBe(409);
    expect((await post('/' + id + '/decision', stale)).statusCode).toBe(409);
    expect(await runAction(sql)).toBe(false);
    const path = '/' + id + '/decision',
      approve = { decision: 'approve', digest };
    expect((await post(path, approve, randomUUID(), 'other')).statusCode).toBe(404);
    expect((await post(path, { ...approve, digest: '0'.repeat(64) })).statusCode).toBe(409);
    expect(
      (await Promise.all([post(path, approve), post(path, approve)]))
        .map((r) => r.statusCode)
        .sort(),
    ).toEqual([200, 409]);
    await expect(
      sql`UPDATE platform_actions SET body='Changed after approval' WHERE id=${id}`,
    ).rejects.toThrow('Immutable action proposal');
    expect(await sql`SELECT state,body FROM platform_actions WHERE id=${original.id}`).toEqual([
      { state: 'rejected', body: comment.body },
    ]);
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
        return Response.json({
          id: 1,
          archived: false,
          disabled: false,
          has_issues: true,
          full_name: 'acme/docs',
          description: null,
        });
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
    expect(record.body).toBe(edited.body + '\n\n<!-- onleash:' + id + ' -->');
    expect(await sql`SELECT 1 FROM platform_execution_usage WHERE operation_id=${id}`).toHaveLength(
      1,
    );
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
        return Response.json({
          id: 1,
          archived: false,
          disabled: false,
          has_issues: true,
          full_name: repo.repo,
          description: 'Docs',
        });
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
      return Response.json({
        id: 1,
        archived: false,
        disabled: false,
        has_issues: true,
        full_name: comment.repo,
        description: null,
      });
    });
    vi.stubGlobal('fetch', provider);
    await runAction(sql);
    const [waiting] =
      await sql`SELECT state, lease_token,lease_until>now()+interval '25 seconds' AS deferred FROM platform_actions WHERE id=${id}`;
    expect(waiting).toMatchObject({ state: 'running', lease_token: null, deferred: true });
    expect(await runAction(sql)).toBe(false);
    await sql`UPDATE platform_actions SET lease_until=now() WHERE id=${id}`;
    expect(await runAction(sql)).toBe(false);
    await sql`UPDATE platform_github_budgets SET blocked_until=now()`;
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
        await sql`UPDATE platform_github_budgets SET blocked_until=now()`;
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
  it.each([
    { phase: 'before', matches: 0 },
    { phase: 'after', matches: 1 },
    { phase: 'after', matches: 2 },
  ])(
    'recovers a process killed $phase mock publication with $matches matches without replay',
    async ({ phase, matches }) => {
      await sql`UPDATE platform_connections SET max_calls=used_calls+5, permissions='["github:comment"]' WHERE id=${connection_id}`;
      const { id, digest } = (await post('', comment)).json();
      expect((await post('/' + id + '/decision', { decision: 'approve', digest })).statusCode).toBe(
        200,
      );
      const child = fork(new URL('./crash-worker.mjs', import.meta.url), [schema, phase], {
        execArgv: ['--import', 'tsx'],
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          TEST_DATABASE_URL: url,
          ONLEASH_ACTIONS_ENABLED: 'true',
          ONLEASH_GITHUB_APP_ID: '123',
          ONLEASH_GITHUB_PRIVATE_KEY: process.env.ONLEASH_GITHUB_PRIVATE_KEY,
        },
      });
      const exit = once(child, 'exit');
      const writes: string[] = [];
      try {
        const reached = await Promise.race([
          once(child, 'message'),
          exit.then(() => {
            throw Error('Worker exited before crash point');
          }),
        ]);
        expect(reached[0].phase).toBe(phase);
        if (phase === 'after') writes.push(reached[0].body);
      } finally {
        child.kill('SIGKILL');
        await exit;
      }
      expect(writes).toEqual(
        phase === 'after' ? [comment.body + '\n\n<!-- onleash:' + id + ' -->'] : [],
      );
      const record = {
        id: 45,
        issue_url: 'https://api.github.com/repos/acme/docs/issues/42',
        performed_via_github_app: { id: 123 },
        body: writes[0],
      };
      const pages: number[] = [];
      vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
        if (path.endsWith('/access_tokens')) return Response.json({ token: 'scoped' });
        if (path.endsWith('/docs'))
          return Response.json({
            id: 1,
            archived: false,
            disabled: false,
            has_issues: true,
            full_name: comment.repo,
            description: null,
          });
        if (path.endsWith('/issues/42')) return Response.json({ id: 2, number: 42, title: 'Docs' });
        if (path.endsWith('/comments')) writes.push(JSON.parse(String(init.body)).body);
        if (matches === 2 && path.includes('?')) {
          const page = Number(new URL(path).searchParams.get('page'));
          pages.push(page);
          // Both pages contain the exact approved marker, but the IDs disagree.
          if (page === 1)
            return Response.json([record], {
              headers: { link: '<https://api.github.com/next>; rel="next"' },
            });
          return Response.json([{ ...record, id: 46 }]);
        }
        return Response.json(path.includes('?') ? (writes.length ? [record] : []) : record);
      });
      expect(await runAction(sql)).toBe(false);
      await sql`UPDATE platform_actions SET lease_until=now() WHERE id=${id} AND state='running'`;
      await runAction(sql);
      expect(await runAction(sql)).toBe(false);
      expect(writes).toHaveLength(phase === 'after' ? 1 : 0);
      if (matches === 2) expect(pages).toEqual([1, 2]);
      expect(await sql`SELECT state FROM platform_actions WHERE id=${id}`).toEqual([
        { state: matches === 1 ? 'verified' : 'manual_review' },
      ]);
      expect(
        await sql`SELECT action_id FROM platform_action_receipts WHERE action_id=${id}`,
      ).toHaveLength(matches === 1 ? 1 : 0);
      expect(
        await sql`SELECT kind FROM platform_action_attempts WHERE action_id=${id} ORDER BY kind`,
      ).toEqual([{ kind: 'dispatch' }, { kind: 'reconcile' }]);
      expect(
        await sql`SELECT operation_id FROM platform_execution_usage WHERE operation_id=${id}`,
      ).toHaveLength(1);
    },
    20000,
  );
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
          return Response.json({
            id: 1,
            archived: false,
            disabled: false,
            has_issues: true,
            full_name: comment.repo,
            description: null,
          });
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
        await sql`UPDATE platform_github_budgets SET blocked_until=now()`;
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
  it('recovers a missed wake, drains the active lease on shutdown and cleans independently', async () => {
    await sql`UPDATE platform_connections SET max_calls=30, permissions='["github:comment"]'`;
    const seed = (await post('', comment)).json();
    await sql`INSERT INTO platform_actions(id,agent_id,organization_id,connection_id,token_hash,installation,idempotency_key,action,repo,issue,body,digest,state,created_at,expires_at,policy_version)
      SELECT gen_random_uuid(),agent_id,organization_id,connection_id,token_hash,installation,'expired-'||i,action,repo,issue,body,digest,'pending',now()-interval '6 minutes',now()-interval '1 minute',policy_version
      FROM platform_actions CROSS JOIN generate_series(1,60) i WHERE id=${seed.id}`;
    const approved = await post('/' + seed.id + '/decision', {
      decision: 'approve',
      digest: seed.digest,
    });
    expect(approved.statusCode, approved.body).toBe(200);
    const calls: string[] = [];
    let body = '';
    let release!: () => void;
    const response = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push(url);
      if (url.endsWith('/access_tokens')) return Response.json({ token: 'scoped' });
      if (url.endsWith('/docs'))
        return Response.json({
          id: 1,
          archived: false,
          disabled: false,
          has_issues: true,
          full_name: comment.repo,
          description: null,
        });
      if (url.endsWith('/issues/42')) return Response.json({ id: 2, number: 42, title: 'Docs' });
      if (url.endsWith('/comments')) {
        body = JSON.parse(String(init.body)).body;
        await response;
      }
      return Response.json({
        id: 45,
        issue_url: 'https://api.github.com/repos/acme/docs/issues/42',
        performed_via_github_app: { id: 123 },
        body,
      });
    });
    const before = (
      await sql`SELECT used_calls FROM platform_connections WHERE id=${connection_id}`
    )[0]!.used_calls;
    // Suppress the enqueue wake and lose the first scheduled tick as well.
    const claim = vi.fn(() => runAction(sql));
    let missed = false;
    const errors = vi.fn();
    const worker = startBackgroundWorkers(
      {
        checks: async () => {},
        webhooks: async () => {},
        actions: async () => {
          if (!missed) {
            missed = true;
            return false;
          }
          return claim();
        },
      },
      errors,
      5000,
    );
    try {
      await vi.waitFor(() => expect(body).toContain(seed.id), { timeout: 8000, interval: 50 });
      const drained = vi.fn();
      const stopping = worker.stop().then(drained);
      expect(
        await sql`SELECT id FROM platform_actions WHERE id=${seed.id} AND state='running'
          AND lease_token IS NOT NULL AND lease_until > now()`,
      ).toHaveLength(1);
      expect(drained).not.toHaveBeenCalled();
      release();
      await stopping;
      expect(claim).toHaveBeenCalledOnce();
      expect(
        await sql`SELECT id FROM platform_actions WHERE id=${seed.id} AND state='verified'
          AND lease_token IS NULL AND lease_until IS NULL`,
      ).toHaveLength(1);
    } finally {
      release();
      await worker.stop();
    }
    expect(errors).not.toHaveBeenCalled();
    const [timing] =
      await sql`SELECT round(1000 * extract(epoch FROM d.created_at-a.created_at))::int AS claim_ms,
      round(1000 * extract(epoch FROM p.expires_at-d.created_at))::int AS remaining_ms
      FROM platform_actions p JOIN platform_action_transitions a ON a.action_id=p.id AND a.state='approved'
      JOIN platform_action_transitions d ON d.action_id=p.id AND d.state='running'
      WHERE p.id=${seed.id}`;
    expect(timing?.claim_ms).toBeLessThan(8000);
    expect(timing?.remaining_ms).toBeGreaterThan(0);
    console.info('Dropped-wake drill', timing);
    expect(
      (await sql`SELECT used_calls FROM platform_connections WHERE id=${connection_id}`)[0]
        ?.used_calls,
    ).toBe(before + 1);
    expect(calls.filter((url) => url.endsWith('/comments'))).toHaveLength(1);
    expect(
      await sql`SELECT id FROM platform_action_attempts WHERE action_id=${seed.id} AND created_at<(SELECT expires_at FROM platform_actions WHERE id=${seed.id})`,
    ).toHaveLength(1);
    expect((await sql`SELECT state FROM platform_actions WHERE id=${seed.id}`)[0]?.state).toBe(
      'verified',
    );
    const backlog = () =>
      sql`SELECT id FROM platform_actions WHERE state='pending' AND idempotency_key LIKE 'expired-%'`;
    expect(await backlog()).toHaveLength(60);
    expect(await expirePendingActions(sql)).toBe(50);
    expect(await backlog()).toHaveLength(10);
    expect(await expirePendingActions(sql)).toBe(10);
    expect(await backlog()).toHaveLength(0);
  }, 15000);
  it('claims earlier deadlines first and breaks ties by creation then ID', async () => {
    await sql`UPDATE platform_connections SET max_calls=30,permissions='["github:repo"]'`;
    const submit = async () =>
      (
        await post('', { action: 'github:repo', repo: comment.repo, connection_id, access_token })
      ).json().id;
    const later = await submit();
    await sql`UPDATE platform_tokens SET expires_at=now()+interval '90 seconds' WHERE token_hash=${sha256(access_token)}`;
    const first = await submit(),
      second = await submit();
    await sql`UPDATE platform_tokens SET expires_at=now()+interval '1 hour' WHERE token_hash=${sha256(access_token)}`;
    vi.stubGlobal('fetch', async (url: string) =>
      Response.json(
        url.endsWith('/access_tokens')
          ? { token: 'scoped' }
          : {
              id: 1,
              archived: false,
              disabled: false,
              has_issues: true,
              full_name: comment.repo,
              description: null,
            },
      ),
    );
    for (const id of [first, second, later]) {
      await runAction(sql);
      expect((await sql`SELECT state FROM platform_actions WHERE id=${id}`)[0]?.state).toBe(
        'verified',
      );
    }
  });
  it('uses UUID order for identical timestamps and never dispatches expired approvals', async () => {
    await sql`UPDATE platform_connections SET max_calls=30,permissions='["github:comment"]'`;
    const seed = (await post('', comment)).json();
    const [low, high] = [randomUUID(), randomUUID()].sort();
    // Copy in reverse order. The changed IDs invalidate the digest so we can
    // observe the claim order without permitting a provider request.
    await sql`INSERT INTO platform_actions(id,agent_id,organization_id,connection_id,token_hash,installation,idempotency_key,action,repo,issue,body,digest,state,created_at,expires_at,policy_version)
    SELECT i,agent_id,organization_id,connection_id,token_hash,installation,i::text,action,repo,issue,body,digest,'approved',created_at,expires_at,policy_version
    FROM platform_actions CROSS JOIN (VALUES (${high!}::uuid),(${low!}::uuid)) ids(i) WHERE id=${seed.id}`;
    const provider = vi.fn();
    vi.stubGlobal('fetch', provider);
    await runAction(sql);
    expect((await sql`SELECT state FROM platform_actions WHERE id=${low!}`)[0]?.state).toBe(
      'cancelled',
    );
    expect((await sql`SELECT state FROM platform_actions WHERE id=${high!}`)[0]?.state).toBe(
      'approved',
    );
    await runAction(sql);
    await post('/' + seed.id + '/decision', { decision: 'approve', digest: seed.digest });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 301000);
      await runAction(sql);
    } finally {
      vi.useRealTimers();
    }
    expect((await sql`SELECT state FROM platform_actions WHERE id=${seed.id}`)[0]?.state).toBe(
      'expired',
    );
    expect(provider).not.toHaveBeenCalled();
  });
  it('rotates concurrent claims past a sustained workspace backlog', async () => {
    const other = await createOrganization(sql, 'Second');
    otherWorkspace = other.organization_id;
    const otherEvent = randomUUID(),
      otherConnection = randomUUID(),
      token = 'z'.repeat(43);
    await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,allow_issues,allow_comments) VALUES (${otherWorkspace},123,22,'acme/docs',1,true,true)`;
    await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES(${otherEvent},${otherWorkspace},'{}',now()+interval '1 hour')`;
    await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at) VALUES(${otherConnection},${agent},${otherEvent},'docs','["github:repo"]','github:acme/docs',10,now()+interval '1 hour')`;
    await sql`INSERT INTO platform_tokens(token_hash,connection_id,expires_at) VALUES(${sha256(token)},${otherConnection},now()+interval '1 hour')`;
    await sql`UPDATE platform_connections SET max_calls=30,permissions='["github:repo"]'`;
    const read = { action: 'github:repo', repo: comment.repo, connection_id, access_token };
    for (let i = 0; i < 8; i++) expect((await post('', read)).statusCode).toBe(202);
    const small = await Promise.all(
      Array.from(
        { length: 3 },
        async () =>
          (
            await post(
              '',
              { ...read, connection_id: otherConnection, access_token: token },
              randomUUID(),
              'other-workspace',
            )
          ).json().id,
      ),
    );
    vi.stubGlobal('fetch', async (url: string) =>
      Response.json(
        url.endsWith('/access_tokens')
          ? { token: 'scoped' }
          : {
              id: 1,
              archived: false,
              disabled: false,
              has_issues: true,
              full_name: comment.repo,
              description: null,
            },
      ),
    );
    for (let i = 1; i <= 3; i++) {
      await Promise.all([runAction(sql), runAction(sql)]);
      expect(
        await sql`SELECT id FROM platform_actions WHERE id IN ${sql(small)} AND state='verified'`,
      ).toHaveLength(i);
    }
    // Only the busy workspace has work left. A provider delay there must
    // survive a new pool while allowing the smaller tenant to make progress.
    const limited = vi.fn(
      async () => new Response(null, { status: 429, headers: { 'retry-after': '31' } }),
    );
    vi.stubGlobal('fetch', limited);
    await runAction(sql);
    const extra = await post(
      '',
      { ...read, connection_id: otherConnection, access_token: token },
      randomUUID(),
      'other-workspace',
    );
    const peer = connectDatabase(url!, schema);
    try {
      const requests: string[] = [];
      vi.stubGlobal('fetch', async (path: string) => {
        requests.push(path);
        return Response.json(
          path.endsWith('/access_tokens')
            ? { token: 'scoped' }
            : {
                id: 1,
                archived: false,
                disabled: false,
                has_issues: true,
                full_name: comment.repo,
                description: null,
              },
        );
      });
      await Promise.all([runAction(peer), runAction(sql)]);
      expect(requests).toHaveLength(2);
      expect(requests[0]).toContain('/installations/22/');
      expect(
        (await sql`SELECT state FROM platform_actions WHERE id=${extra.json().id}`)[0]?.state,
      ).toBe('verified');
      expect(await runAction(peer)).toBe(false);
    } finally {
      await peer.end();
    }
    await sql`UPDATE platform_actions SET state='cancelled',lease_until=NULL,lease_token=NULL WHERE state IN ('approved','running')`;
  });
  it('atomically caps per-request reservations and resumes after the window', async () => {
    await sql`UPDATE platform_connections SET max_calls=30,permissions='["github:repo"]'`;
    const read = { action: 'github:repo', repo: comment.repo, connection_id, access_token };
    for (let i = 0; i < 3; i++) expect((await post('', read)).statusCode).toBe(202);
    await sql`INSERT INTO platform_github_budgets(installation_id,requests) VALUES('11',59)`;
    const fetch = vi.fn(async (path: string) =>
      Response.json(
        path.endsWith('/access_tokens')
          ? { token: 'scoped' }
          : {
              id: 1,
              archived: false,
              disabled: false,
              has_issues: true,
              full_name: comment.repo,
              description: null,
            },
      ),
    );
    vi.stubGlobal('fetch', fetch);
    await Promise.all([runAction(sql), runAction(sql), runAction(sql)]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(
      (await sql`SELECT requests FROM platform_github_budgets WHERE installation_id='11'`)[0]
        ?.requests,
    ).toBe(60);
    expect(await runAction(sql)).toBe(false);
    await sql`UPDATE platform_github_budgets SET window_start=now()-interval '2 minutes'`;
    await sql`UPDATE platform_actions SET lease_until=now() WHERE state='running'`;
    for (let i = 0; i < 3; i++) await runAction(sql);
    expect(fetch).toHaveBeenCalledTimes(7);
    expect(
      (await sql`SELECT requests FROM platform_github_budgets WHERE installation_id='11'`)[0]
        ?.requests,
    ).toBe(6);
  });
  it('persists provider exhaustion even on a successful response', async () => {
    await sql`UPDATE platform_connections SET max_calls=30,permissions='["github:repo"]'`;
    const read = { action: 'github:repo', repo: comment.repo, connection_id, access_token };
    const { id } = (await post('', read)).json();
    const fetch = vi.fn(async () =>
      Response.json(
        { token: 'scoped' },
        {
          headers: {
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 80),
          },
        },
      ),
    );
    vi.stubGlobal('fetch', fetch);
    await runAction(sql);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(
      (
        await sql`SELECT blocked_until>now()+interval '70 seconds' AS delayed FROM platform_github_budgets WHERE installation_id='11'`
      )[0]?.delayed,
    ).toBe(true);
    await sql`UPDATE platform_actions SET state='cancelled',lease_until=NULL WHERE id=${id}`;
  });
  it.each([false, true])(
    'keeps the takeover receipt when the original comment succeeds late, stopped=%s',
    async (stopped) => {
      let stopId: string | null = null;
      await sql`UPDATE platform_connections SET max_calls=30,permissions='["github:comment"]'`;
      const { id, digest } = (await post('', comment)).json();
      expect((await post('/' + id + '/decision', { decision: 'approve', digest })).statusCode).toBe(
        200,
      );
      let writes = 0;
      const record = {
        id: 51,
        body: '',
        issue_url: 'https://api.github.com/repos/acme/docs/issues/42',
        performed_via_github_app: { id: 123 },
      };
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        if (url.endsWith('/access_tokens')) return Response.json({ token: 'scoped' });
        if (url.endsWith('/docs'))
          return Response.json({
            id: 1,
            archived: false,
            disabled: false,
            has_issues: true,
            full_name: comment.repo,
            description: null,
          });
        if (url.endsWith('/issues/42')) return Response.json({ id: 2, number: 42, title: 'Docs' });
        if (url.endsWith('/comments')) {
          writes++;
          record.body = JSON.parse(String(init.body)).body;
          if (stopped) {
            stopId = (await dispatchCommand(sql, ['stop', 'global'])).id;
            await expect(
              dispatchCommand(sql, ['resume', 'global', stopId!, '--reviewed']),
            ).rejects.toThrow('reconcile');
          }
          await sql`UPDATE platform_actions SET lease_until=now() WHERE id=${id}`;
          await runAction(sql);
          return Response.json({ ...record, id: 52 });
        }
        if (url.includes('/comments?')) return Response.json([record]);
        return Response.json({ ...record, id: url.endsWith('/52') ? 52 : 51 });
      });
      const used = async () =>
        (await sql`SELECT used_calls FROM platform_connections WHERE id=${connection_id}`)[0]!
          .used_calls;
      const before = await used();
      await Promise.all([runAction(sql), runAction(sql)]);
      expect(await used()).toBe(before + 1);
      expect(writes).toBe(1);
      expect(
        await sql`SELECT kind FROM platform_action_attempts WHERE action_id=${id} ORDER BY kind`,
      ).toMatchObject([{ kind: 'dispatch' }, { kind: 'reconcile' }]);
      expect(
        (await sql`SELECT receipt FROM platform_action_receipts WHERE action_id=${id}`)[0]?.receipt
          .id,
      ).toBe(51);
      if (stopped) {
        expect((await dispatchCommand(sql, ['status', 'global'])).stopped).toBe(true);
        expect(
          (await dispatchCommand(sql, ['resume', 'global', stopId!, '--reviewed'])).blocked,
        ).toBe(false);
      }
    },
  );
  it('limits pending proposals to remaining calls without charging pending work', async () => {
    await sql`UPDATE platform_connections SET max_calls=used_calls+1,permissions='["github:comment"]' WHERE id=${connection_id}`;
    const race = await Promise.all([post('', comment), post('', comment)]);
    expect(race.map((r) => r.statusCode).sort()).toEqual([202, 429]);
    await sql`UPDATE platform_actions SET state='cancelled' WHERE state='pending'`;
    expect((await post('', comment)).statusCode).toBe(202);
    await sql`UPDATE platform_actions SET state='cancelled' WHERE state='pending'`;
  });
  it('limits open proposals per connection while allowing identical retries', async () => {
    await sql`UPDATE platform_connections SET max_calls=used_calls+30, permissions='["github:comment"]'`;
    const key = randomUUID();
    const first = (await post('', comment, key)).json();
    const burst = await Promise.all(Array.from({ length: 21 }, () => post('', comment)));
    expect(burst.filter((r) => r.statusCode === 429)).toHaveLength(2);
    expect((await post('', comment, key)).json().id).toBe(first.id);
    await sql`UPDATE platform_actions SET state='cancelled' WHERE state='pending'`;
  });
  it('denies dispatch when daily comments are exhausted without consuming another call', async () => {
    const request = (await post('', comment)).json();
    await post('/' + request.id + '/decision', { decision: 'approve', digest: request.digest });
    const used = async () =>
      (await sql`SELECT used_calls FROM platform_connections WHERE id=${connection_id}`)[0]!
        .used_calls;
    const before = await used();
    await sql`INSERT INTO platform_execution_usage(organization_id,operation_id,kind,charged_at)
      SELECT organization_id,gen_random_uuid(),'comment',now() FROM platform_events CROSS JOIN generate_series(1,10) WHERE id=${event}`;
    await runAction(sql);
    expect(await used()).toBe(before);
    expect(await sql`SELECT state FROM platform_actions WHERE id=${request.id}`).toEqual([
      { state: 'cancelled' },
    ]);
    expect(
      await sql`SELECT 1 FROM platform_action_attempts WHERE action_id=${request.id}`,
    ).toHaveLength(0);
  });
  it('stops approved work on pause and revocation', async () => {
    await sql`UPDATE platform_connections SET max_calls=30`;
    for (const pause of [true, false]) {
      const { id, digest } = (await post('', comment)).json();
      await post('/' + id + '/decision', { decision: 'approve', digest });
      if (pause) await sql`UPDATE platform_agents SET paused_at=now()`;
      else await sql`UPDATE platform_connections SET revoked_at=now()`;
      expect((await post('', comment)).statusCode).toBe(403);
      await runAction(sql);
      expect((await sql`SELECT state FROM platform_actions WHERE id=${id}`)[0]?.state).toBe(
        'cancelled',
      );
      await sql`UPDATE platform_agents SET paused_at=NULL`;
    }
  });
  it('requires a fresh proposal and digest to revise a comment and never authorizes altered text', async () => {
    const localEvent = randomUUID();
    const localConnection = randomUUID();
    const localToken = 'r'.repeat(43);
    const localComment = {
      ...comment,
      connection_id: localConnection,
      access_token: localToken,
    };
    await sql`UPDATE platform_actions SET state='cancelled' WHERE state IN ('pending','approved','running','unknown')`;
    await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES(${localEvent},${org},'{}',now()+interval '1 hour')`;
    await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at) VALUES(${localConnection},${agent},${localEvent},'docs','["github:comment"]','github:acme/docs',3,now()+interval '1 hour')`;
    await sql`INSERT INTO platform_tokens(token_hash,connection_id,expires_at) VALUES(${sha256(localToken)},${localConnection},now()+interval '1 hour')`;

    const firstKey = randomUUID();
    const secondKey = randomUUID();
    const originalResponse = await post('', { ...localComment, body: 'Original text' }, firstKey);
    expect(originalResponse.statusCode, originalResponse.body).toBe(202);
    const original = originalResponse.json();
    expect(original.state).toBe('pending');

    // Editing in place under the same idempotency key is rejected.
    expect((await post('', { ...localComment, body: 'Revised text' }, firstKey)).statusCode).toBe(
      409,
    );

    // Revising requires a fresh proposal with a new idempotency key and digest.
    const revisedResponse = await post('', { ...localComment, body: 'Revised text' }, secondKey);
    expect(revisedResponse.statusCode, revisedResponse.body).toBe(202);
    const revised = revisedResponse.json();
    expect(revised.id).not.toBe(original.id);
    expect(revised.digest).not.toBe(original.digest);
    expect(revised.state).toBe('pending');

    // Approving the revised proposal with the old digest fails and leaves it pending.
    expect(
      (await post('/' + revised.id + '/decision', { decision: 'approve', digest: original.digest }))
        .statusCode,
    ).toBe(409);
    expect((await sql`SELECT state FROM platform_actions WHERE id=${revised.id}`)[0]?.state).toBe(
      'pending',
    );

    // Rejecting the original leaves the revised proposal independently pending.
    expect(
      (await post('/' + original.id + '/decision', { decision: 'reject', digest: original.digest }))
        .statusCode,
    ).toBe(200);
    expect((await sql`SELECT state FROM platform_actions WHERE id=${revised.id}`)[0]?.state).toBe(
      'pending',
    );

    // Approving the revised proposal dispatches only the exact revised text.
    const posted: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url.endsWith('/access_tokens')) return Response.json({ token: 'scoped' });
      if (url.endsWith('/docs'))
        return Response.json({
          id: 1,
          archived: false,
          disabled: false,
          has_issues: true,
          full_name: 'acme/docs',
          description: null,
        });
      if (url.endsWith('/issues/42')) return Response.json({ id: 2, number: 42, title: 'docs' });
      if (url.endsWith('/issues/42/comments')) {
        posted.push(JSON.parse(String(init.body)).body);
      } else if (!url.endsWith('/issues/comments/99') || posted.length === 0) {
        throw Error('Unexpected comment request');
      }
      return Response.json({
        id: 99,
        issue_url: 'https://api.github.com/repos/acme/docs/issues/42',
        performed_via_github_app: { id: 123 },
        body: posted.at(-1),
      });
    });
    expect(
      (await post('/' + revised.id + '/decision', { decision: 'approve', digest: revised.digest }))
        .statusCode,
    ).toBe(200);
    await runAction(sql);
    expect(posted).toEqual(['Revised text\n\n<!-- onleash:' + revised.id + ' -->']);
    expect(
      await sql`SELECT a.state,a.digest,r.receipt FROM platform_actions a
        JOIN platform_action_receipts r ON r.action_id=a.id WHERE a.id IN (${original.id},${revised.id})`,
    ).toEqual([
      {
        state: 'verified',
        digest: revised.digest,
        receipt: { id: 99, url: 'https://github.com/acme/docs/issues/42#issuecomment-99' },
      },
    ]);

    // Direct tampering with a stored approved body or digest is rejected by the DB trigger.
    const tampered = (
      await post('', { ...localComment, body: 'Approved text' }, randomUUID())
    ).json();
    expect(
      (
        await post('/' + tampered.id + '/decision', {
          decision: 'approve',
          digest: tampered.digest,
        })
      ).statusCode,
    ).toBe(200);
    await expect(
      sql`UPDATE platform_actions SET body='Tampered text' WHERE id=${tampered.id}`,
    ).rejects.toThrow(/Immutable action proposal/);
    await expect(
      sql`UPDATE platform_actions SET digest=${'0'.repeat(64)} WHERE id=${tampered.id}`,
    ).rejects.toThrow(/Immutable action proposal/);
    await sql`UPDATE platform_actions SET state='cancelled' WHERE id=${tampered.id}`;
    expect(posted).toHaveLength(1);
  });
});
