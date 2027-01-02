import { attest, inspectHistoricalProof, publicKey, summarize, type Job } from '@leash/agent';
import { duringRevocation } from './during-revocation.js';
import { agentAuditRetention, connectionAuditRetention } from '../src/agent-audit-retention.js';
import { usageRetention } from '../src/usage-retention.js';
import * as egress from '../src/egress.js';
import { deliverNotification, notificationTargets } from '../src/notifications.js';
import { plan, reserveExecution } from '../src/plan.js';
import { researchRetention } from '../src/research-retention.js';
import { workspaceControl } from '../src/workspace-control.js';
import { teamRetention } from '../src/team-retention.js';
import { readFileSync } from 'node:fs';
import { dispatchCommand } from '../src/dispatch-command.js';
import { dispatchRetention } from '../src/dispatch-retention.js';
import { receiptRetention } from '../src/receipt-retention.js';
import { actionRetention } from '../src/action-retention.js';
import { jobRetention } from '../src/job-retention.js';
import { retentionCommand } from '../src/retention-command.js';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  connectDatabase,
  createOrganization,
  migrate,
  pruneExpired,
  sha256,
  type Database,
} from '../src/database.js';
import { runAction } from '../src/services/actions/index.js';
import { matchesCommentReceipt } from '../../../packages/sdk/src/index.js';
import { runPlatformJobOnce } from '../src/platform-worker.js';
import type { PlatformRuntime } from '../src/services/platform-runtime.js';
import type { CheckOutcome } from '@leash/shared';

const url = process.env.TEST_DATABASE_URL;
if (
  process.env.ONLEASH_READ_FIXTURE &&
  (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
) {
  throw Error('Use disposable local PostgreSQL for fixture reads');
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}
describe.skipIf(!url)('Connected workflows with PostgreSQL', () => {
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  let admin: Database, sql: Database, app: ReturnType<typeof buildApp>;
  let org: Awaited<ReturnType<typeof createOrganization>>, other: typeof org;
  let ownerToken: string, strangerToken: string;
  const owner = '0x' + '1'.repeat(40),
    stranger = '0x' + '2'.repeat(40);
  const result = (): CheckOutcome => ({
    result: 'passed',
    method: 'repo_summary_readback',
    observed_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 300000).toISOString(),
    detail: { rubric: 'repo-summary-v1' },
    evidence: [{ kind: 'task_digest', ref: '0x' + '3'.repeat(64) }],
  });
  const runtime: PlatformRuntime = {
    provision: vi.fn(async (id: string) => ({
      endpoint: 'https://runtime.example/agents/' + id,
      public_key: generateKeyPairSync('ed25519')
        .publicKey.export({ format: 'pem', type: 'spki' })
        .toString(),
    })),
    execute: vi.fn(async () => result()),
  };
  const headers = (token: string) => ({ authorization: 'Bearer ' + token });
  const post = (path: string, token: string, payload: object = {}, key?: string) =>
    app.inject({
      method: 'POST',
      url: '/v1/platform' + path,
      headers: { ...headers(token), ...(key ? { 'idempotency-key': key } : {}) },
      payload,
    });
  const get = (path: string, token: string) =>
    app.inject({ method: 'GET', url: '/v1/platform' + path, headers: headers(token) });
  async function connected(
    max = 5,
    permissions = ['research:run'],
    resource = 'github:Samarth208P/Leash',
    existingAgent?: string,
    workspace = org,
  ) {
    const agent = existingAgent
      ? { id: existingAgent }
      : (
          await post('/agents/managed', ownerToken, { name: 'Research agent' }, randomUUID())
        ).json();
    expect(agent.id).toBeDefined();
    const event = (
      await post('/events', workspace.api_key, {
        name: 'Research sprint',
        description: 'Research public source',
        kind: 'task',
        resource,
        expires_at: new Date(Date.now() + 3600000).toISOString(),
        roles: [{ name: 'Researcher', permissions, max_calls: max }],
      })
    ).json();
    const response = await post('/connections', ownerToken, {
      agent_id: agent.id,
      event_id: event.id,
      role: 'Researcher',
      max_calls: max,
      consent: true,
    });
    expect(response.statusCode, response.body).toBe(201);
    const id = response.json().connection_id as string;
    const token = (await post(`/owner/connections/${id}/token`, ownerToken)).json()
      .access_token as string;
    return { id, agent_id: agent.id as string, token };
  }
  it.skipIf(!process.env.ONLEASH_READ_FIXTURE)(
    'checks live selected fixture reads',
    async () => {
      const file = process.env.ONLEASH_READ_FIXTURE!;
      const { owner: login, id, pem } = JSON.parse(readFileSync(file, 'utf8'));
      const installation = process.env.ONLEASH_READ_INSTALLATION!;
      const repositoryId = process.env.ONLEASH_READ_REPOSITORY!;
      if (
        !/^[a-z0-9-]{1,39}$/i.test(login) ||
        ![installation, repositoryId, id].every((v) => /^[1-9]\d*$/.test(v))
      )
        throw Error('Invalid fixture');
      const repo = login + '/onleash-local-fixture';
      const root = 'https://api.github.com/repos/' + repo;
      const original = globalThis.fetch;
      let requests = 0;
      vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'true')
        .stubEnv('ONLEASH_GITHUB_APP_ID', String(id))
        .stubEnv('ONLEASH_GITHUB_PRIVATE_KEY', pem);
      // Fail closed even if the adapter starts requesting broader capabilities.
      vi.stubGlobal('fetch', async (target: string, init: RequestInit) => {
        requests++;
        if (
          init.method === 'POST' &&
          target === 'https://api.github.com/app/installations/' + installation + '/access_tokens'
        ) {
          const scope = JSON.parse(String(init.body));
          if (
            JSON.stringify(scope.repositories) !== '["onleash-local-fixture"]' ||
            !['{"metadata":"read"}', '{"issues":"read"}'].includes(
              JSON.stringify(scope.permissions),
            )
          )
            throw Error('Unexpected scope');
        } else if ((init.method ?? 'GET') !== 'GET' || ![root, root + '/issues/1'].includes(target))
          throw Error('Unexpected provider request');
        return original(target, { ...init, redirect: 'error' });
      });
      try {
        await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,allow_issues,allow_comments)
        VALUES (${org.organization_id},${id},${installation},${repo},${repositoryId},true,false)`;
        const c = await connected(5, ['github:repo', 'github:issue'], 'github:' + repo);
        const submit = (input: object) =>
          post(
            '/actions',
            org.api_key,
            { connection_id: c.id, access_token: c.token, repo, ...input },
            randomUUID(),
          );
        expect(
          (await submit({ action: 'github:repo', repo: login + '/unselected-fixture' })).statusCode,
        ).toBe(403);
        expect(
          (await submit({ action: 'github:comment', issue: 1, body: 'Denied fixture' })).statusCode,
        ).toBe(403);
        expect(requests).toBe(0);
        expect(await sql`SELECT 1 FROM platform_actions`).toHaveLength(0);
        for (const input of [{ action: 'github:repo' }, { action: 'github:issue', issue: 1 }]) {
          const proposal = await submit(input);
          expect(proposal.statusCode).toBe(202);
          await runAction(sql);
          const [result] = await sql`SELECT a.state,r.receipt->>'url' AS url FROM platform_actions a
          LEFT JOIN platform_action_receipts r ON r.action_id=a.id WHERE a.id=${proposal.json().id}`;
          expect(result?.state).toBe('verified');
          expect(
            result?.url === 'https://github.com/' + repo + (input.issue ? '/issues/1' : ''),
          ).toBe(true);
        }
        expect(requests).toBe(5);
        const { checkFixtureClient } = await import('../../../packages/mcp/test/fixture-client.js');
        const pair = await post('/owner/connections/' + c.id + '/mcp-pair', ownerToken);
        expect(pair.statusCode).toBe(200);
        const exchange = await post('/mcp/exchange', '', { code: pair.json().code });
        expect(exchange.statusCode).toBe(200);
        const credential = exchange.json();
        const origin = await app.listen({ host: '127.0.0.1', port: 0 });
        await checkFixtureClient(
          origin,
          repo,
          credential,
          () => runAction(sql),
          async () => {
            const revoked = await post('/mcp/revoke', credential.access_token);
            expect(revoked.statusCode).toBe(200);
          },
        );
        expect(requests).toBe(8);
      } finally {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      }
    },
    60000,
  );

  it.each(['pair', 'exchange'])('rejects MCP %s during revocation', async (operation) => {
    vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'true')
      .stubEnv('ONLEASH_GITHUB_APP_ID', '123')
      .stubEnv('ONLEASH_GITHUB_PRIVATE_KEY', githubKey);
    try {
      await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,allow_issues,allow_comments)
        VALUES (${org.organization_id},123,11,'acme/first',1,true,true)`;
      const grant = await connected(5, ['github:repo'], 'github:acme/first');
      const pair = () => post('/owner/connections/' + grant.id + '/mcp-pair', ownerToken);
      const code = operation === 'exchange' ? (await pair()).json().code : undefined;
      if (operation === 'exchange') expect(code).toBeTruthy();
      const status = await duringRevocation(
        sql,
        grant.id,
        async () =>
          (await (operation === 'pair' ? pair() : post('/mcp/exchange', ownerToken, { code })))
            .statusCode,
      );
      expect(
        await sql`SELECT 1 FROM platform_tokens WHERE connection_id=${grant.id} AND token_hash LIKE 'pair:%'`,
      ).toHaveLength(0);
      expect(status).toBe(operation === 'pair' ? 404 : 403);
      expect(
        await sql`SELECT 1 FROM platform_tokens WHERE connection_id=${grant.id} AND token_hash LIKE 'mcp:%'`,
      ).toHaveLength(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('never attaches a later installation to a pre-existing connection', async () => {
    vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'true')
      .stubEnv('ONLEASH_GITHUB_APP_ID', '123')
      .stubEnv('LEASH_EXTERNAL_WORKER', 'true');
    try {
      const connect = () => connected(5, ['github:repo'], 'github:acme/first');
      const original = await connect();
      await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id)
        VALUES (${org.organization_id},123,11,'acme/first',1)`;
      const current = await connect();
      const connections = async () => (await get('/owner/connections', ownerToken)).json().items;
      expect(await connections()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: original.id, github_bound: false }),
          expect.objectContaining({ id: current.id, github_bound: true }),
        ]),
      );
      const submit = (grant: typeof original) =>
        post(
          '/actions',
          org.api_key,
          {
            connection_id: grant.id,
            access_token: grant.token,
            action: 'github:repo',
            repo: 'acme/first',
          },
          randomUUID(),
        );
      expect((await submit(original)).statusCode).toBe(403);
      vi.stubEnv('ONLEASH_GITHUB_APP_ID', '456');
      expect(await connections()).toContainEqual(
        expect.objectContaining({ id: current.id, github_bound: false }),
      );
      expect((await submit(current)).statusCode).toBe(403);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('resolves workspace installations for API and MCP and cancels stale dispatch', async () => {
    vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'true')
      .stubEnv('ONLEASH_GITHUB_APP_ID', '123')
      .stubEnv('ONLEASH_GITHUB_PRIVATE_KEY', githubKey);
    const paths: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url.endsWith('/access_tokens')) {
        paths.push(new URL(url).pathname + ':' + JSON.parse(String(init.body)).repositories[0]);
        return Response.json({ token: 'scoped' });
      }
      return Response.json({
        id: 1,
        archived: false,
        disabled: false,
        has_issues: true,
        full_name: url.split('/repos/')[1],
        description: null,
      });
    });
    try {
      await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,allow_issues,allow_comments) VALUES (${org.organization_id},123,11,'acme/first',1,true,true),(${other.organization_id},123,22,'acme/second',1,true,true)`;
      const a = await connected(5, ['github:repo'], 'github:acme/first');
      const b = await connected(5, ['github:repo'], 'github:acme/second', a.agent_id, other);
      const proposal = {
        connection_id: a.id,
        access_token: a.token,
        action: 'github:repo',
        repo: 'acme/first',
      };
      const submit = () => post('/actions', org.api_key, proposal, randomUUID());
      expect((await post('/actions', other.api_key, proposal, randomUUID())).statusCode).toBe(403);
      expect((await submit()).statusCode).toBe(202);
      const { code } = (await post('/owner/connections/' + b.id + '/mcp-pair', ownerToken)).json();
      const profile = async () => (await get('/agents/' + b.agent_id, ownerToken)).json();
      expect(await profile()).toMatchObject({
        key_control: 'managed_runtime',
        paired_assistant: false,
      });
      const exchanges = await Promise.all([
        post('/mcp/exchange', ownerToken, { code }),
        post('/mcp/exchange', ownerToken, { code }),
      ]);
      expect(exchanges.map((r) => r.statusCode).sort()).toEqual([200, 403]);
      const { access_token } = exchanges.find((r) => r.statusCode === 200)!.json();
      expect(await profile()).toMatchObject({
        key_control: 'managed_runtime',
        paired_assistant: true,
      });
      expect((await get('/agents', ownerToken)).json().items).toMatchObject([
        { paired_assistant: true },
      ]);
      const paired = await post(
        '/mcp/actions',
        access_token,
        { ...proposal, connection_id: b.id, access_token, repo: 'acme/second' },
        randomUUID(),
      );
      expect(paired.statusCode, paired.body).toBe(202);
      await runAction(sql);
      await runAction(sql);
      expect(paths.sort()).toEqual([
        '/app/installations/11/access_tokens:first',
        '/app/installations/22/access_tokens:second',
      ]);
      const stale = (await submit()).json();
      await sql`UPDATE platform_github_bindings SET revoked_at=now() WHERE installation_id=11`;
      await expect(
        sql`UPDATE platform_github_bindings SET revoked_at=NULL WHERE installation_id=11`,
      ).rejects.toMatchObject({ code: '23514' });
      await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,allow_issues,allow_comments) VALUES (${org.organization_id},123,11,'acme/first',1,true,true)`;
      await runAction(sql);
      expect((await sql`SELECT state FROM platform_actions WHERE id=${stale.id}`)[0]?.state).toBe(
        'cancelled',
      );
      expect((await submit()).statusCode).toBe(403);
      expect(paths).toHaveLength(2);
      await post('/mcp/revoke', access_token);
      expect(await profile()).toMatchObject({ paired_assistant: false });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('serializes competing workspace and installation bindings', async () => {
    const bind = (workspace: string, id: number) =>
      sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,allow_issues,allow_comments) VALUES (${workspace},123,${id},'acme/first',1,true,true)`;
    for (const competing of [bind(other.organization_id, 11), bind(org.organization_id, 22)]) {
      const outcomes = await Promise.allSettled([bind(org.organization_id, 11), competing]);
      expect(outcomes.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      expect(outcomes.find((x) => x.status === 'rejected')?.reason).toMatchObject({
        code: '23505',
      });
      await sql`UPDATE platform_github_bindings SET revoked_at=now() WHERE revoked_at IS NULL`;
    }
  });
  it('stops only the requested workspace, honors overlapping stops and requires the latest reviewed stop', async () => {
    vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'true')
      .stubEnv('ONLEASH_GITHUB_APP_ID', '123')
      .stubEnv('ONLEASH_GITHUB_PRIVATE_KEY', githubKey);
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/access_tokens')) {
        calls.push(url);
        return Response.json({ token: 'scoped' });
      }
      return Response.json({
        id: 1,
        archived: false,
        disabled: false,
        has_issues: true,
        full_name: 'acme/docs',
        description: null,
      });
    });
    try {
      for (const [workspace, installation] of [
        [org, 11],
        [other, 22],
      ] as const) {
        await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id) VALUES (${workspace.organization_id},123,${installation},'acme/docs',1)`;
        const c = await connected(5, ['github:repo'], 'github:acme/docs', undefined, workspace);
        expect(
          (
            await post(
              '/actions',
              workspace.api_key,
              {
                connection_id: c.id,
                access_token: c.token,
                action: 'github:repo',
                repo: 'acme/docs',
              },
              randomUUID(),
            )
          ).statusCode,
        ).toBe(202);
      }
      const scope = org.organization_id;
      const stop = await dispatchCommand(sql, ['stop', scope]);
      await runAction(sql);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toContain('/22/');
      expect(await runAction(sql)).toBe(false);
      const hold = await workspaceControl(sql, ['suspend', scope, 'abuse', 'CASE-1']);
      const all = await dispatchCommand(sql, ['stop', 'global']);
      await expect(dispatchCommand(sql, ['resume', scope, stop.id!])).rejects.toThrow();
      await expect(
        dispatchCommand(sql, ['resume', scope, randomUUID(), '--reviewed']),
      ).rejects.toThrow();
      await dispatchCommand(sql, ['resume', scope, stop.id!, '--reviewed']);
      expect(await runAction(sql)).toBe(false);
      expect((await dispatchCommand(sql, ['status', scope])).blocked).toBe(true);
      const results = await Promise.allSettled(
        [1, 2].map(() => dispatchCommand(sql, ['resume', 'global', all.id!, '--reviewed'])),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await runAction(sql)).toBe(false);
      await workspaceControl(sql, ['resume', scope, hold.event!.id, 'CASE-2', '--reviewed']);
      expect(await runAction(sql)).toBe(true);
      expect(calls[1]).toContain('/11/');
      expect(await sql`SELECT id FROM platform_dispatch_events`).toHaveLength(4);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
  const query = readFileSync(new URL('../../../scripts/queue-status.sql', import.meta.url), 'utf8');
  const dispatchQuery = readFileSync(
    new URL('../../../scripts/dispatch-status.sql', import.meta.url),
    'utf8',
  );
  // The operator budget applies to each snapshot. Allow setup and all reads to
  // finish before the next test truncates the same tables.
  const snapshot = () =>
    sql.begin('read only', async (tx) => {
      await tx.unsafe(query.slice(query.indexOf('SET LOCAL'), query.indexOf('WITH queues')));
      const [row] = await tx.unsafe(
        query.slice(query.indexOf('WITH queues'), query.lastIndexOf('COMMIT;')),
      );
      const [dispatch] = await tx.unsafe(dispatchQuery);
      const { dispatch_warning, stalled } = row!.json_build_object.actions;
      expect(dispatch!.status).toEqual({ dispatch_warning, stalled });
      return row!.json_build_object;
    });

  it('counts onboarding once per workspace with a full first day inside retention', async () => {
    const report = readFileSync(
      new URL('../../../scripts/onboarding.sql', import.meta.url),
      'utf8',
    );
    const readCounts = async () => {
      const [row] = await sql.unsafe(report);
      return row!.onboarding;
    };
    expect(await readCounts()).toEqual({ started: 0, no_event: 0, no_connection: 0, connected: 0 });
    await connected();
    await connected();
    await connected(5, ['research:run'], undefined, undefined, other);
    await sql`UPDATE organizations SET created_at=now()-interval '48 hours'`;
    await sql`INSERT INTO organizations(id,name,api_key_hash,created_at) VALUES
      (gen_random_uuid(),'no event','fixture-none',now()-interval '25 hours'),
      (gen_random_uuid(),'expired','fixture-old',now()-interval '337 hours')`;
    await sql`UPDATE platform_events SET created_at=now()-interval '47 hours'`;
    // The other workspace connected too late. Revocation does not erase prior consent.
    await sql`UPDATE platform_connections c SET created_at=now()-interval '46 hours',revoked_at=now()
      FROM platform_events e WHERE e.id=c.event_id AND e.organization_id=${org.organization_id}`;
    expect(await readCounts()).toEqual({ started: 3, no_event: 1, no_connection: 1, connected: 1 });
    await sql`UPDATE organizations SET created_at=now()-interval '337 hours' WHERE id=${org.organization_id}`;
    expect(await readCounts()).toEqual({ started: 2, no_event: 1, no_connection: 1, connected: 0 });
  });
  it('measures database pressure and the tightest live provider budget without identifiers', async () => {
    const empty = await snapshot();
    expect(empty.database.size_bytes).toBeGreaterThan(0);
    expect(empty.database.client_connections).toBeGreaterThan(0);
    expect(empty.database.app_connections).toBeGreaterThan(0);
    expect(empty.database.max_connections).toBeGreaterThan(0);
    expect(empty.provider).toMatchObject({ installations: 0, blocked: 0, minimum_remaining: null });
    await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,allow_issues,allow_comments) VALUES
      (${org.organization_id},123,987654321,'private/one',1,true,true),
      (${other.organization_id},123,987654322,'private/two',2,true,true)`;
    await sql`INSERT INTO platform_github_budgets(installation_id,requests,window_start,blocked_until) VALUES
      ('987654321',56,now(),null),('987654322',60,now()-interval '2 minutes',null),('999999999',60,now(),null)`;
    expect((await snapshot()).provider).toMatchObject({
      installations: 2,
      blocked: 0,
      minimum_remaining: 4,
    });
    await sql`UPDATE platform_github_budgets SET blocked_until=now()+interval '30 seconds' WHERE installation_id='987654322'`;
    const blocked = await snapshot();
    expect(blocked.provider).toMatchObject({ installations: 2, blocked: 1, minimum_remaining: 0 });
    expect(blocked.provider.longest_wait_seconds).toBeGreaterThan(0);
    expect(JSON.stringify(blocked)).not.toMatch(/private|98765432/);
    await sql`TRUNCATE platform_github_budgets`;
  }, 20_000);
  it('reports expired leases, dead deliveries and only unresolved owner reviews', async () => {
    const c = await connected(5, ['github:comment']);
    const id = randomUUID();
    await sql`INSERT INTO platform_actions(id,agent_id,organization_id,connection_id,token_hash,installation,idempotency_key,action,repo,issue,body,digest,state,created_at,expires_at,policy_version)
      VALUES (${id},${c.agent_id},${org.organization_id},${c.id},'private-token','123:11','private-key','github:comment','private/repo',1,'private-body','digest','pending',now()-interval '3 minutes',now()+interval '2 minutes',1)`;
    const request = randomUUID();
    const run = randomUUID();
    await sql`INSERT INTO agent_requests(id,organization_id,input,state,idempotency_key,input_hash,setup_token_hash,setup_expires_at,deadline)
      VALUES (${request},${org.organization_id},'{}','completed','fixture','fixture','fixture',now(),now())`;
    await sql`INSERT INTO check_runs(id,request_id,checks,idempotency_key,input_hash,state)
      VALUES (${run},${request},'[]','fixture','fixture','completed')`;
    await sql`INSERT INTO outbox(id,request_id,run_id,url,envelope,state)
      VALUES (gen_random_uuid(),${request},${run},'https://private.invalid','{}','dead')`;
    await sql`UPDATE platform_actions SET state='running',lease_until=now()-interval '2 minutes',lease_token=gen_random_uuid() WHERE id=${id}`;
    const initial = await snapshot();
    expect(initial.queues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'actions', expired_leases: 1, ready: 1 }),
        expect.objectContaining({ name: 'webhooks', needs_review: 1, ready: 0 }),
      ]),
    );
    expect(JSON.stringify(initial)).not.toContain('private');
    await sql`UPDATE platform_actions SET state='manual_review',lease_until=null,lease_token=null WHERE id=${id}`;
    for (const outcome of ['inconclusive', 'not_found']) {
      await sql`INSERT INTO platform_action_reviews(action_id,reviewer,outcome,evidence) VALUES (${id},${owner},${outcome},'private evidence')`;
      const report = await snapshot();
      expect(report.queues).toContainEqual(
        expect.objectContaining({
          name: 'actions',
          expired_leases: 0,
          ready: 0,
          needs_review: outcome === 'inconclusive' ? 1 : 0,
        }),
      );
      expect(JSON.stringify(report)).not.toContain('private');
    }
  }, 20_000);
  it('separates owner wait from stalled dispatch and reports progress without private data', async () => {
    const c = await connected(5, ['github:comment']);
    const id = randomUUID();
    await sql`INSERT INTO platform_actions(id,agent_id,organization_id,connection_id,token_hash,installation,idempotency_key,action,repo,issue,body,digest,state,created_at,expires_at,policy_version)
      VALUES (${id},${c.agent_id},${org.organization_id},${c.id},'private-token','123:11','private-key','github:comment','private/repo',1,'private-body','digest','pending',now()-interval '3 minutes',now()+interval '2 minutes',1)`;
    const pending = await snapshot();
    expect(pending.pending_owner).toBe(1);
    expect(pending.actions.oldest_owner_wait_seconds).toBeGreaterThanOrEqual(180);
    expect(pending.actions).toMatchObject({ dispatch_warning: false, stalled: false });
    await sql`UPDATE platform_actions SET state='approved' WHERE id=${id}`;
    const approved = await snapshot();
    expect(approved.actions).toMatchObject({ dispatch_warning: false, stalled: false });
    expect(
      approved.queues.find((q: { name: string }) => q.name === 'actions').oldest_due_seconds,
    ).toBeLessThan(30);
    await sql`UPDATE platform_action_transitions SET created_at=now()-interval '30 seconds' WHERE action_id=${id} AND state='approved'`;
    expect((await snapshot()).actions).toMatchObject({ dispatch_warning: true, stalled: false });
    await sql`UPDATE platform_action_transitions SET created_at=now()-interval '75 seconds' WHERE action_id=${id} AND state='approved'`;
    const delayed = await snapshot();
    expect(delayed.actions).toMatchObject({ dispatch_warning: true, stalled: true });
    expect(delayed.actions.oldest_approved_seconds).toBeGreaterThanOrEqual(75);
    expect(delayed.actions.shortest_remaining_seconds).toBeGreaterThan(0);
    expect((await app.inject({ method: 'GET', url: '/ready' })).statusCode).toBe(200);
    await sql`UPDATE platform_actions SET state='running' WHERE id=${id}`;
    await sql`UPDATE platform_actions SET state='failed' WHERE id=${id}`;
    const report = await snapshot();
    expect(report.actions).toMatchObject({
      dispatch_warning: false,
      stalled: false,
      claimed: 1,
      failed: 1,
      verified: 0,
    });
    expect(report.actions.approval_to_claim_p95_ms).toBeGreaterThanOrEqual(75000);
    expect(report.actions.owner_wait_p95_ms).toBeGreaterThanOrEqual(100000);
    expect(report.actions.remaining_at_claim_min_ms).toBeGreaterThan(0);
    expect(JSON.stringify(report)).not.toContain('private');
    await sql`UPDATE platform_action_transitions SET created_at=now()-interval '20 minutes' WHERE action_id=${id} AND state='running'`;
    await sql`INSERT INTO platform_action_transitions(action_id,state) VALUES (${id},'running')`;
    expect((await snapshot()).actions).toMatchObject({
      claimed: 0,
      approval_to_claim_p95_ms: null,
      remaining_at_claim_min_ms: null,
    });
  }, 30_000);
  const enqueue = (c: { id: string; token: string }, key = randomUUID()) =>
    post('/jobs', org.api_key, { connection_id: c.id, access_token: c.token }, key);
  // One disposable key for the mocked provider. Generating it inside each
  // race can exhaust the test timeout before the first request even starts.
  let githubKey: string;
  beforeAll(async () => {
    githubKey = generateKeyPairSync('rsa', { modulusLength: 2048 })
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
      .toString();
    admin = connectDatabase(url!);
    await admin`CREATE SCHEMA ${admin(schema)}`;
    sql = connectDatabase(url!, schema);
    await migrate(sql);
  });
  beforeEach(async () => {
    await app?.close();
    await sql`TRUNCATE organizations,platform_agents,platform_sessions,rate_buckets,platform_dispatch_events CASCADE`;
    org = await createOrganization(sql, 'Organizer');
    other = await createOrganization(sql, 'Other');
    ownerToken = randomBytes(32).toString('base64url');
    strangerToken = randomBytes(32).toString('base64url');
    for (const [token, subject] of [
      [ownerToken, owner],
      [strangerToken, stranger],
    ] as const) {
      await sql`INSERT INTO platform_accounts(subject) VALUES (${subject}) ON CONFLICT DO NOTHING`;
      await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES (${sha256(token)},${subject},now()+interval '1 hour')`;
    }
    vi.mocked(runtime.provision).mockClear();
    vi.mocked(runtime.execute)
      .mockReset()
      .mockImplementation(async () => result());
    app = buildApp({
      sql,
      signingKey: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString(),
      setupSecret: 's'.repeat(40),
      publicUrl: 'https://api.example',
      workflows: { runtime },
      organizationRateLimit: 1000,
    });
  });

  it('removes provider content before receipt evidence and protects unresolved operations', async () => {
    const c = await connected(5, ['github:issue']);
    const second = await connected(5, ['github:issue'], 'github:example/other', c.agent_id, other);
    const seed = async (hours: number, state = 'verified', foreign = false) => {
      const id = randomUUID();
      await sql`INSERT INTO platform_actions(id,organization_id,connection_id,agent_id,token_hash,installation,policy_version,idempotency_key,action,repo,issue,digest,state,expires_at)
        VALUES (${id},${foreign ? other.organization_id : org.organization_id},${foreign ? second.id : c.id},${c.agent_id},'token','123:11',1,${id},'github:issue','example/fixture',1,'digest',${state},now())`;
      await sql`UPDATE platform_action_transitions SET created_at=now()-${hours}*interval '1 hour' WHERE action_id=${id}`;
      await sql`INSERT INTO platform_action_receipts(action_id,receipt,created_at)
        VALUES (${id},'{"id":12,"url":"https://github.com/example/fixture/issues/1","title":"private"}',now()-${hours}*interval '1 hour')`;
      return id;
    };
    const old = await seed(721),
      aged = await seed(337),
      fresh = await seed(335),
      unresolved = await seed(800, 'manual_review'),
      foreign = await seed(800, 'verified', true);
    const late = await seed(800);
    const description = await seed(336);
    await sql`UPDATE platform_action_receipts SET receipt='{"id":13,"description":"private"}' WHERE action_id=${description}`;
    await sql`UPDATE platform_action_transitions SET created_at=now() WHERE action_id=${late}`;
    const run = (mode: 'preview' | 'apply') =>
      receiptRetention(sql, owner, c.agent_id, org.organization_id, {
        mode,
        hold: false,
        workspaceHold: false,
      });
    await expect(
      receiptRetention(sql, owner, c.agent_id, org.organization_id, { mode: 'apply', hold: false }),
    ).rejects.toThrow('hold');
    await expect(
      receiptRetention(sql, owner, c.agent_id, org.organization_id, {
        mode: 'apply',
        workspaceHold: false,
      }),
    ).rejects.toThrow('hold');
    expect(await receiptRetention(sql, stranger, c.agent_id, org.organization_id)).toEqual({
      applied: false,
      redacted: 0,
      expired: 0,
    });
    expect(
      await receiptRetention(sql, owner, c.agent_id, org.organization_id, { batch: 1 }),
    ).toEqual({ applied: false, redacted: 0, expired: 1 });
    expect(await run('preview')).toEqual({ applied: false, redacted: 2, expired: 1 });
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM platform_actions WHERE id=${old} FOR UPDATE`;
      expect(await run('apply')).toEqual({ applied: true, redacted: 2, expired: 0 });
    });
    expect(await run('apply')).toEqual({ applied: true, redacted: 0, expired: 1 });
    expect(await run('apply')).toEqual({ applied: true, redacted: 0, expired: 0 });
    expect((await get('/receipts/' + aged, ownerToken)).json().receipt).toEqual({
      id: 12,
      url: 'https://github.com/example/fixture/issues/1',
    });
    expect((await get('/receipts/' + old, ownerToken)).statusCode).toBe(404);
    expect((await get('/receipts/' + description, ownerToken)).json().receipt).toEqual({ id: 13 });
    expect(
      await sql`SELECT id FROM platform_actions WHERE id=${old} AND state='verified'`,
    ).toHaveLength(1);
    for (const id of [fresh, unresolved, foreign, late])
      expect((await get('/receipts/' + id, ownerToken)).json().receipt.title).toBe('private');
  });
  it('expires closed reviews atomically without reopening unresolved actions', async () => {
    const c = await connected(5, ['github:comment']);
    const scope = org.organization_id;
    const seed = async (outcome: string, hours: number) => {
      const id = randomUUID();
      await sql`INSERT INTO platform_actions(id,organization_id,connection_id,agent_id,token_hash,installation,policy_version,idempotency_key,action,repo,issue,digest,state,created_at,expires_at)
        VALUES (${id},${scope},${c.id},${c.agent_id},'token','123:11',1,${id},'github:comment','example/fixture',1,'digest','manual_review',now()-interval '32 days',now()-interval '31 days')`;
      await sql`UPDATE platform_action_transitions SET created_at=now()-interval '31 days' WHERE action_id=${id}`;
      await sql`INSERT INTO platform_action_reviews(action_id,reviewer,outcome,evidence,created_at)
        VALUES(${id},${owner},'inconclusive','early',now()-interval '31 days'),
        (${id},${owner},${outcome},'latest',now()-${hours}*interval '1 hour')`;
      await sql`INSERT INTO platform_execution_usage VALUES(${scope},${id},'comment',now()-interval '31 days')`;
      return id;
    };
    const closed = await seed('confirmed', 720),
      pending = await seed('inconclusive', 721),
      recent = await seed('not_found', 719);
    await sql`UPDATE platform_connections SET revoked_at=now()-interval '31 days' WHERE id=${c.id}`;
    await sql`UPDATE platform_tokens SET expires_at=now()-interval '1 hour' WHERE connection_id=${c.id}`;
    const run = () =>
      actionRetention(sql, owner, c.agent_id, scope, {
        mode: 'apply',
        hold: false,
        workspaceHold: false,
      });
    expect((await run()).actions).toBe(0);
    expect((await usageRetention(sql, scope, { mode: 'apply', hold: false })).charges).toBe(1);
    await expect(
      sql`DELETE FROM platform_action_reviews WHERE action_id=${closed}`,
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      sql.begin(async (tx) => {
        await tx`SELECT set_config('onleash.review_retention',${scope},true)`;
        await tx`DELETE FROM platform_action_reviews WHERE action_id=${closed} AND outcome='confirmed'`;
      }),
    ).rejects.toThrow('parent action');
    expect(
      await sql`SELECT id FROM platform_action_reviews WHERE action_id=${closed}`,
    ).toHaveLength(2);
    expect((await run()).actions).toBe(1);
    expect((await run()).actions).toBe(0);
    expect(
      await sql`SELECT id FROM platform_action_reviews WHERE action_id=${closed}`,
    ).toHaveLength(0);
    expect(
      await sql`SELECT id FROM platform_action_reviews WHERE action_id IN (${pending},${recent})`,
    ).toHaveLength(4);
    expect(await sql`SELECT operation_id FROM platform_execution_usage`).toHaveLength(2);
  });

  it('retires terminal action history only after replay and charge dependencies clear', async () => {
    const c = await connected(5, ['github:issue']);
    const seed = async (state: string) => {
      const id = randomUUID();
      await sql`INSERT INTO platform_actions(id,organization_id,connection_id,agent_id,token_hash,installation,policy_version,idempotency_key,action,repo,issue,digest,state,created_at,expires_at)
        VALUES (${id},${org.organization_id},${c.id},${c.agent_id},'token','123:11',1,${id},'github:issue','example/fixture',1,'digest',${state},now()-interval '32 days',now()-interval '31 days')`;
      await sql`UPDATE platform_action_transitions SET created_at=now()-interval '31 days' WHERE action_id=${id}`;
      return id;
    };
    const id = await seed('failed'),
      charged = await seed('verified'),
      unknown = await seed('unknown'),
      recent = await seed('cancelled'),
      receipt = await seed('verified');
    await sql`INSERT INTO platform_action_attempts(id,action_id,kind,created_at) VALUES(gen_random_uuid(),${id},'dispatch',now()-interval '31 days'),(gen_random_uuid(),${recent},'dispatch',now())`;
    await sql`INSERT INTO platform_execution_usage VALUES (${org.organization_id},${charged},'read',now()-interval '31 days')`;
    await sql`INSERT INTO platform_action_receipts(action_id,receipt) VALUES(${receipt},'{"id":5}')`;
    const run = () =>
      actionRetention(sql, owner, c.agent_id, org.organization_id, {
        mode: 'apply',
        hold: false,
        workspaceHold: false,
      });
    expect((await run()).actions).toBe(0);
    await sql`UPDATE platform_connections SET revoked_at=now()-interval '31 days' WHERE id=${c.id}`;
    expect((await run()).actions).toBe(0);
    await sql`UPDATE platform_tokens SET expires_at=now()-interval '1 second' WHERE connection_id=${c.id}`;
    await sql`UPDATE platform_codes SET expires_at=now()-interval '1 second' WHERE connection_id=${c.id}`;
    await expect(
      actionRetention(sql, owner, c.agent_id, org.organization_id, { mode: 'apply', hold: false }),
    ).rejects.toThrow('hold');
    expect((await actionRetention(sql, owner, c.agent_id, other.organization_id)).actions).toBe(0);
    expect(await actionRetention(sql, owner, c.agent_id, org.organization_id)).toEqual({
      applied: false,
      actions: 1,
    });
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM platform_actions WHERE id=${id} FOR UPDATE`;
      expect((await run()).actions).toBe(0);
    });
    expect((await run()).actions).toBe(1);
    expect((await run()).actions).toBe(0);
    expect(await sql`SELECT FROM platform_action_attempts WHERE action_id=${id}`).toHaveLength(0);
    expect(await sql`SELECT FROM platform_action_transitions WHERE action_id=${id}`).toHaveLength(
      0,
    );
    expect(
      await sql`SELECT FROM platform_actions WHERE id IN ${sql([unknown, recent, charged, receipt])}`,
    ).toHaveLength(4);
  });

  it('expires only complete superseded suspension pairs and preserves the active hold', async () => {
    const workspace = org.organization_id;
    async function pair(scope: string, hours: number) {
      const start = randomUUID(),
        end = randomUUID();
      await sql`INSERT INTO platform_workspace_controls(id,organization_id,suspended,reason,case_ref,reviewed_id,created_at)
        VALUES (${start},${scope},true,'maintenance','CASE-1',NULL,now()-interval '800 hours'),
          (${end},${scope},false,'cleared','CASE-1',${start},now()-${hours}*interval '1 hour')`;
      return { start, end };
    }
    const expired = await pair(workspace, 720);
    const args = ['controls', workspace];
    const apply = () => retentionCommand(sql, [...args, '--apply', '--workspace-cleared']);
    expect(await apply()).toEqual({ applied: true, pairs: 0 });
    await pair(workspace, 719);
    await pair(other.organization_id, 725);
    await workspaceControl(sql, ['suspend', workspace, 'security', 'CASE-2']);
    await workspaceControl(sql, ['suspend', other.organization_id, 'capacity', 'CASE-3']);
    await expect(retentionCommand(sql, [...args, '--apply'])).rejects.toThrow('Usage');
    expect(await retentionCommand(sql, args)).toEqual({ applied: false, pairs: 1 });
    await expect(
      sql.begin(async (tx) => {
        await tx`SELECT set_config('onleash.control_retention',${workspace},true)`;
        await tx`DELETE FROM platform_workspace_controls WHERE id=${expired.end}`;
      }),
    ).rejects.toMatchObject({ code: '23514' });
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM platform_workspace_controls WHERE id=${expired.start} FOR UPDATE`;
      expect(await apply()).toEqual({ applied: true, pairs: 0 });
    });
    expect(await apply()).toEqual({ applied: true, pairs: 1 });
    expect(await apply()).toEqual({ applied: true, pairs: 0 });
    for (const scope of [workspace, other.organization_id]) {
      expect(await sql`SELECT workspace_suspended(${scope}) AS held`).toEqual([{ held: true }]);
      expect(
        await sql`SELECT id FROM platform_workspace_controls WHERE organization_id=${scope}`,
      ).toHaveLength(3);
    }
  });

  it('expires reviewed dispatch pairs without changing active workspace or global stops', async () => {
    const scope = org.organization_id;
    async function pair(target: string, hours: number): Promise<[string, string]> {
      const stop = await dispatchCommand(sql, ['stop', target]);
      const resume = await dispatchCommand(sql, ['resume', target, stop.id!, '--reviewed']);
      await sql`UPDATE platform_dispatch_events SET created_at=now()-${hours}*interval '1 hour'
        WHERE id IN (${stop.id},${resume.id})`;
      return [stop.id!, resume.id!];
    }
    const first = await pair(scope, 800);
    const second = await pair(scope, 721);
    const fresh = await pair(scope, 719);
    const foreign = await pair(other.organization_id, 800);
    const global = await pair('global', 800);
    expect((await dispatchRetention(sql, 'global')).pairs).toBe(0);
    expect((await dispatchRetention(sql, other.organization_id)).pairs).toBe(0);
    await dispatchCommand(sql, ['stop', scope]);
    await dispatchCommand(sql, ['stop', 'global']);
    const status = await dispatchCommand(sql, ['status', scope]);
    expect((await dispatchRetention(sql, 'global')).pairs).toBe(1);
    await expect(dispatchRetention(sql, scope, { mode: 'apply' })).rejects.toThrow('hold');
    expect(await dispatchRetention(sql, scope)).toEqual({ applied: false, pairs: 2 });
    const apply = () => dispatchRetention(sql, scope, { mode: 'apply', hold: false, batch: 1 });
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM platform_dispatch_events WHERE id=${first[1]} FOR UPDATE`;
      expect((await apply()).pairs).toBe(1);
      expect(
        await sql`SELECT id FROM platform_dispatch_events WHERE id IN ${sql(second)}`,
      ).toHaveLength(0);
      expect((await apply()).pairs).toBe(0);
    });
    expect((await apply()).pairs).toBe(1);
    expect((await apply()).pairs).toBe(0);
    expect(await dispatchCommand(sql, ['status', scope])).toEqual(status);
    const grant = await connected(5, ['github:comment']);
    const action = randomUUID();
    await sql`INSERT INTO platform_actions(id,agent_id,organization_id,connection_id,token_hash,installation,idempotency_key,action,repo,issue,body,digest,state,created_at,expires_at,policy_version)
      VALUES (${action},${grant.agent_id},${scope},${grant.id},'fixture','123:11','fixture','github:comment','private/repo',1,'fixture','digest','manual_review',now(),now()+interval '1 minute',1)`;
    const cleanGlobal = () => dispatchRetention(sql, 'global', { mode: 'apply', hold: false });
    expect((await cleanGlobal()).pairs).toBe(0);
    await sql`UPDATE platform_actions SET state='failed' WHERE id=${action}`;
    expect((await cleanGlobal()).pairs).toBe(1);
    expect(
      await sql`SELECT id FROM platform_dispatch_events WHERE id IN ${sql(global)}`,
    ).toHaveLength(0);
    expect((await dispatchCommand(sql, ['status', 'global'])).stopped).toBe(true);
    expect(
      await sql`SELECT id FROM platform_dispatch_events WHERE id IN ${sql([...fresh, ...foreign])}`,
    ).toHaveLength(4);
  });

  it('previews and expires team records in isolated batches without removing access controls', async () => {
    await sql`INSERT INTO platform_accounts(subject) VALUES ('former') ON CONFLICT DO NOTHING`;
    for (const { organization_id: id } of [org, other]) {
      await sql`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${id},${owner},'owner'),(${id},${stranger},'admin')`;
      await sql`INSERT INTO platform_removed_members(organization_id,subject) VALUES(${id},'former')`;
      await sql`INSERT INTO platform_transfers(organization_id,sender,recipient,expires_at) VALUES (${id},${owner},${stranger},now()-interval '15 days')`;
      await sql`INSERT INTO platform_invitations(organization_id,issuer,recipient,role,token_hash,expires_at)
 SELECT ${id},${owner},id,'member',gen_random_uuid()::text,now()-age_days*interval '1 day'
 FROM platform_accounts CROSS JOIN unnest(ARRAY[16,15,13,-1]) AS age_days WHERE subject=${stranger}`;
      await sql`INSERT INTO platform_team_history(organization_id,actor,operation,target,allowed,created_at)
 SELECT ${id},${owner},'invite',id,true,now()-age_days*interval '1 day'
 FROM platform_accounts CROSS JOIN unnest(ARRAY[32,31,29]) AS age_days WHERE subject=${stranger}`;
    }
    const id = org.organization_id;
    const run = () => teamRetention(sql, id, { mode: 'apply', hold: false, batch: 1 });
    expect(await teamRetention(sql, id)).toEqual({
      applied: false,
      invitations: 2,
      transfers: 1,
      history: 2,
    });
    await expect(teamRetention(sql, id, { mode: 'apply' })).rejects.toThrow('hold');
    await expect(teamRetention(sql, id, { batch: 0 })).rejects.toThrow('batch');
    // A later FK failure must roll back removals in the earlier tables too.
    await sql`CREATE TABLE retention_guard (id uuid PRIMARY KEY REFERENCES platform_team_history(id))`;
    await sql`INSERT INTO retention_guard SELECT id FROM platform_team_history WHERE organization_id=${id} ORDER BY created_at,id LIMIT 1`;
    await expect(run()).rejects.toMatchObject({ code: '23503' });
    await sql`DROP TABLE retention_guard`;
    expect(await run()).toEqual({ applied: true, invitations: 1, transfers: 1, history: 1 });
    expect(await run()).toEqual({ applied: true, invitations: 1, transfers: 0, history: 1 });
    expect(await run()).toEqual({ applied: true, invitations: 0, transfers: 0, history: 0 });
    expect(await teamRetention(sql, other.organization_id)).toEqual({
      applied: false,
      invitations: 2,
      transfers: 1,
      history: 2,
    });
    expect(await sql`SELECT id FROM platform_invitations WHERE organization_id=${id}`).toHaveLength(
      2,
    );
    expect(
      await sql`SELECT id FROM platform_team_history WHERE organization_id=${id}`,
    ).toHaveLength(1);
    expect(
      await sql`SELECT subject FROM platform_memberships WHERE organization_id=${id}`,
    ).toHaveLength(2);
    expect(
      await sql`SELECT subject FROM platform_removed_members WHERE organization_id=${id}`,
    ).toHaveLength(1);
  });
  afterAll(async () => {
    await app?.close();
    await sql?.end();
    await admin`DROP SCHEMA IF EXISTS ${admin(schema)} CASCADE`;
    await admin?.end();
  });
  it('contains a managed seed compromise across agents and requires new consent', async () => {
    let seed = randomBytes(32).toString('hex');
    const provision = vi.mocked(runtime.provision);
    const original = provision.getMockImplementation()!;
    provision.mockImplementation(async (id) => ({
      endpoint: 'https://runtime.example/agents/' + id,
      public_key: publicKey(seed, id),
    }));
    try {
      const first = await connected();
      const second = await connected();
      const path = '/agents/' + first.agent_id;
      const profile = (await get(path, ownerToken)).json();
      const job: Job = {
        request_id: first.agent_id,
        repo: 'owner/project',
        nonce: randomUUID(),
        expires_at: Date.now() + 60000,
        operation: 'repo-summary-v1',
        commit: 'a'.repeat(40),
      };
      const receipt = attest(
        seed,
        job,
        summarize(
          job.commit!,
          '# Recovery fixture\n\nThis disposable agent verifies a controlled recovery exercise.',
        ),
      );
      const observed = Date.now();
      expect((await enqueue(first)).statusCode).toBe(202);
      expect((await post('/owner/pause', ownerToken)).statusCode).toBe(200);
      for (const grant of [first, second]) expect((await enqueue(grant)).statusCode).toBe(403);
      await runPlatformJobOnce(sql, runtime);
      expect(runtime.execute).not.toHaveBeenCalled();
      seed = randomBytes(32).toString('hex');
      // A different seed cannot prove ownership of the previous slot.
      expect(
        (await post(path + '/keys/managed', ownerToken, { fingerprint: profile.fingerprint }))
          .statusCode,
      ).toBe(503);
      for (const grant of [first, second]) {
        expect((await post('/agents/' + grant.agent_id + '/disable', ownerToken)).statusCode).toBe(
          200,
        );
      }
      const fresh = await connected();
      expect((await get('/agents/' + fresh.agent_id, ownerToken)).json().public_key).toBe(
        publicKey(seed, fresh.agent_id),
      );
      for (const grant of [first, second]) {
        expect((await enqueue(grant)).statusCode).toBe(403);
        expect(
          (await post('/owner/connections/' + grant.id + '/token', ownerToken)).statusCode,
        ).toBe(404);
      }
      expect((await enqueue(fresh)).statusCode).toBe(202);
      const [key] = profile.keys;
      expect(
        inspectHistoricalProof(receipt, job, observed, profile.keys, [
          { key_id: key.id, from: key.valid_from, until: null },
        ]),
      ).toEqual({ key_id: key.id, compromised: true });
    } finally {
      provision.mockImplementation(original);
    }
  });
  it('requires fresh owner proof, rotates once, cuts existing access and records only lifecycle facts', async () => {
    const c = await connected();
    const path = '/agents/' + c.agent_id;
    const profile = (await get(path, ownerToken)).json();
    await sql`INSERT INTO platform_accounts(subject) VALUES(${owner}) ON CONFLICT DO NOTHING`;
    const rotate = (token: string) =>
      post(path + '/keys/managed', token, { fingerprint: profile.fingerprint });
    expect((await rotate(strangerToken)).statusCode).toBe(404);
    await sql`UPDATE platform_sessions SET created_at=now()-interval '10 minutes'`;
    expect((await rotate(ownerToken)).statusCode).toBe(403);
    await sql`UPDATE platform_sessions SET created_at=now()`;
    const provision = vi.mocked(runtime.provision);
    const original = provision.getMockImplementation()!;
    provision.mockImplementation(async (id, signal) =>
      id === c.agent_id ? profile : original(id, signal),
    );
    try {
      const answers = await Promise.all([rotate(ownerToken), rotate(ownerToken)]);
      expect(answers.map((x) => x.statusCode).sort()).toEqual([200, 409]);
      const next = (await get(path, ownerToken)).json();
      expect(next.id).toBe(c.agent_id);
      expect(next.fingerprint).not.toBe(profile.fingerprint);
      expect(next.keys).toHaveLength(2);
      expect(next.endpoint).not.toBe(profile.endpoint);
      expect((await enqueue(c)).statusCode).toBe(403);
      expect((await get(path + '/audit', strangerToken)).statusCode).toBe(404);
      const events = (await get(path + '/audit', ownerToken)).json().items;
      expect(events.map((e: { event: string }) => e.event)).toEqual([
        'connection_revoked',
        'key_rotated',
        'connection_granted',
        'registered',
      ]);
      expect(JSON.stringify(events)).not.toContain(c.token);
    } finally {
      provision.mockImplementation(original);
    }
  });
  it('reconciles a UTC period across connections, tied timestamps and three pages', async () => {
    const first = await connected();
    const second = await connected(5, undefined, undefined, first.agent_id);
    for (const c of [first, second]) {
      await sql`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason,created_at)
        SELECT gen_random_uuid(),${c.id},i::text,'hash','research:run','example',${c === first},'fixture',
        CASE WHEN i=0 THEN '2026-11-30T23:59:59Z'::timestamptz WHEN i=54 THEN '2026-12-02T00:00:00Z'::timestamptz
        ELSE '2026-12-01T00:00:00Z'::timestamptz END FROM generate_series(0,54) i`;
    }
    const root = '/agents/' + first.agent_id;
    const range = '?from=2026-12-01T00:00:00.000Z&to=2026-12-02T00:00:00.000Z';
    expect((await get(root + '/metrics' + range, ownerToken)).json()).toMatchObject({
      allowed: 53,
      denied: 53,
    });
    const path = root + '/activity' + range;
    const downloaded = (await get(root + '/export' + range, ownerToken)).json();
    expect(downloaded.items).toHaveLength(106);
    expect(Object.keys(downloaded.items[0]).sort()).toEqual([
      'action',
      'allowed',
      'created_at',
      'id',
    ]);
    expect((await get(root + '/export' + range, strangerToken)).statusCode).toBe(404);
    expect((await get(path + '&cursor=' + randomUUID(), ownerToken)).statusCode).toBe(400);
    expect(
      (await get(root + '/export?from=2026-12-02T00:00:00Z&to=2026-12-01T00:00:00Z', ownerToken))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await get(root + '/export?from=2025-01-01T00:00:00Z&to=2025-01-02T00:00:00Z', ownerToken)
      ).json().items,
    ).toEqual([]);
    expect((await get(path, strangerToken)).statusCode).toBe(404);
    expect((await get(root + '/activity?from=2026-12-01T00:00:00Z', ownerToken)).statusCode).toBe(
      400,
    );
    const rows: { id: string; allowed: boolean; created_at: string }[] = [];
    let cursor = '';
    for (const size of [50, 50, 6]) {
      const page = (await get(path + cursor, ownerToken)).json();
      expect(page.items).toHaveLength(size);
      rows.push(...page.items);
      cursor = page.next_cursor ? '&cursor=' + page.next_cursor : '';
    }
    expect(cursor).toBe('');
    expect(new Set(rows.map((row) => row.id)).size).toBe(106);
    expect(rows.filter((row) => row.allowed)).toHaveLength(53);
    expect(rows.every((row) => row.created_at === '2026-12-01T00:00:00.000Z')).toBe(true);
    expect(rows.map((r) => r.id)).toEqual(
      rows
        .map((r) => r.id)
        .sort()
        .reverse(),
    );
    await sql`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason,created_at)
    SELECT gen_random_uuid(),${first.id},'large-'||i,'hash','research:run','example',true,'fixture',
    CASE WHEN i=1 THEN '2026-12-01T23:59:59.999999Z'::timestamptz ELSE '2026-12-01T12:00:00Z'::timestamptz END FROM generate_series(1,3001) i`;
    let after = '',
      count = 0;
    for (let i = 0; i < 7; i++) {
      const result = (await get(root + '/export' + range + after, ownerToken)).json();
      count += result.items.length;
      after = result.next_cursor ? '&cursor=' + result.next_cursor : '';
    }
    expect(after).toBe('');
    expect(count).toBe(3107);
    expect((await get(root + '/metrics' + range, ownerToken)).json().allowed).toBe(3054);
    await sql`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason,created_at)
    SELECT gen_random_uuid(),${first.id},'split-'||i,'hash','research:run','example',true,'fixture',
    '2026-12-01T00:00:00Z' FROM generate_series(1,16900) i`;
    expect((await get(root + '/export-parts' + range, strangerToken)).statusCode).toBe(404);
    const { parts } = (await get(root + '/export-parts' + range, ownerToken)).json();
    expect(parts).toHaveLength(2);
    expect(parts[0].allowed + parts[0].denied).toBe(20000);
    expect(parts[1].allowed + parts[1].denied).toBe(7);
    const tail = (
      await get(root + '/export' + range + '&cursor=' + parts[0].last_id, ownerToken)
    ).json();
    expect(tail.items).toHaveLength(7);
    expect(tail.items.at(-1).id).toBe(parts[1].last_id);
    expect(tail.next_cursor).toBeNull();
  }, 15_000); // Includes seeding 20,007 decisions with workspace checks on each row.
  it('paginates tied owner lists and preserves scoped boundaries', async () => {
    await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key)
      SELECT gen_random_uuid(),${owner},'Agent','','','key-'||i FROM generate_series(1,201) i`;
    const first = (await get('/agents', ownerToken)).json();
    expect(first.items).toHaveLength(200);
    const path = '/agents?cursor=' + first.next_cursor;
    const last = (await get(path, ownerToken)).json();
    expect(last.next_cursor).toBeNull();
    expect(last.items).toHaveLength(1);
    expect((await get(path, strangerToken)).json().items).toHaveLength(0);
  });
  it('aggregates before cursor pagination and separates decisions from verified executions', async () => {
    const c = await connected();
    await sql`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason)
 SELECT gen_random_uuid(),${c.id},i::text,'hash','research:run','example',false,'limit_reached' FROM generate_series(1,105) i`;
    const root = '/agents/' + c.agent_id;
    const first = (await get(root + '/activity', ownerToken)).json();
    const second = (await get(root + '/activity?cursor=' + first.next_cursor, ownerToken)).json();
    expect(new Set([...first.items, ...second.items].map((d) => d.id)).size).toBe(100);
    expect((await get(root + '/metrics', ownerToken)).json()).toMatchObject({
      denied: 105,
      success_rate: null,
      verified_research: 0,
      verified_github: 0,
      unresolved: 0,
    });
  });
  it('requires a separate approval for a comment even on a granted connection', async () => {
    const c = await connected(1, ['github:comment']);
    const response = await post(
      '/authorize',
      org.api_key,
      {
        connection_id: c.id,
        access_token: c.token,
        resource: 'github:Samarth208P/Leash',
        action: 'github:comment',
      },
      randomUUID(),
    );
    expect(response.json()).toMatchObject({ allowed: false, reason: 'approval_required' });
  });
  it('groups only completed comparisons by version, agent and selected period', async () => {
    const c = await connected();
    const path = '/agents/' + c.agent_id + '/metrics';
    const v1 = { task: 'repo-summary-v1', evaluator: 'readback-v1', runtime: '1.0' };
    const v2 = { ...v1, runtime: '2.0' };
    const passed = (evaluation: typeof v1) => ({
      ...result(),
      detail: { rubric: v1.task, evaluation },
    });
    const outcomes: CheckOutcome[] = [
      result(),
      passed(v1),
      {
        result: 'failed',
        method: 'repo_summary_readback',
        observed_at: new Date().toISOString(),
        detail: { reason: 'summary_differs_from_source', evaluation: v1 },
      },
      passed(v2),
    ];
    for (const outcome of outcomes) {
      vi.mocked(runtime.execute).mockResolvedValueOnce(outcome);
      expect((await enqueue(c)).statusCode).toBe(202);
      await runPlatformJobOnce(sql, runtime);
    }
    expect((await get(path, ownerToken)).json().evaluations).toEqual([
      { ...v1, passed: 1, failed: 1 },
      { ...v2, passed: 1, failed: 0 },
    ]);
    expect(
      (await get(path + '?from=2000-01-01T00:00:00Z&to=2000-01-02T00:00:00Z', ownerToken)).json()
        .evaluations,
    ).toEqual([]);
    expect((await get(path, strangerToken)).statusCode).toBe(404);
    const second = await connected();
    expect(
      (await get('/agents/' + second.agent_id + '/metrics', ownerToken)).json().evaluations,
    ).toEqual([]);
  });
  it('clears disabled profiles without releasing key or registration replay protection', async () => {
    const key = randomUUID();
    const register = () => post('/agents/managed', ownerToken, { name: 'Private profile' }, key);
    const { id } = (await register()).json();
    const [account] = await sql`SELECT id FROM platform_accounts WHERE subject=${owner}`;
    const [original] = await sql`SELECT public_key FROM platform_agents WHERE id=${id}`;
    const command = ['profiles', account!.id, id];
    const apply = () => retentionCommand(sql, [...command, '--apply', '--agent-cleared']);
    await expect(retentionCommand(sql, [...command, '--apply'])).rejects.toThrow('Usage');
    await expect(retentionCommand(sql, ['profiles', randomUUID(), id])).rejects.toThrow('scope');
    await sql`UPDATE platform_agents SET description='personal details',paused_at=now()-interval '500 hours' WHERE id=${id}`;
    expect(await apply()).toEqual({ applied: true, profiles: 0 });
    await sql`UPDATE platform_agents SET disabled_at=now()-interval '335 hours' WHERE id=${id}`;
    expect(await apply()).toEqual({ applied: true, profiles: 0 });
    await sql`UPDATE platform_agents SET disabled_at=now()-interval '336 hours' WHERE id=${id}`;
    const [before] =
      await sql`SELECT disabled_at,name,description FROM platform_agents WHERE id=${id}`;
    const overview = ['overview', 'agent', account!.id, id];
    await expect(
      retentionCommand(sql, [...overview, '--apply', '--agent-cleared']),
    ).rejects.toThrow('Usage');
    await expect(retentionCommand(sql, ['overview', 'agent', randomUUID(), id])).rejects.toThrow(
      'scope',
    );
    expect(await retentionCommand(sql, overview)).toMatchObject({
      applied: false,
      agent: {
        profiles: { applied: false, profiles: 1 },
        keys: { applied: false },
        agent: { applied: false },
      },
    });
    expect(await retentionCommand(sql, command)).toEqual({ applied: false, profiles: 1 });
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM platform_agents WHERE id=${id} FOR UPDATE`;
      expect(await apply()).toEqual({ applied: true, profiles: 0 });
    });
    expect(await sql`SELECT name,description FROM platform_agents WHERE id=${id}`).toMatchObject([
      { name: 'Private profile', description: 'personal details' },
    ]);
    expect(await apply()).toEqual({ applied: true, profiles: 1 });
    expect(await apply()).toEqual({ applied: true, profiles: 0 });
    expect(
      await sql`SELECT name,description,endpoint,disabled_at,public_key FROM platform_agents WHERE id=${id}`,
    ).toMatchObject([
      {
        name: 'Deleted agent',
        description: '',
        endpoint: '',
        disabled_at: before!.disabled_at,
        public_key: original!.public_key,
      },
    ]);
    expect((await register()).statusCode).toBe(409);
  });

  it('retains disabled profiles until outstanding work and manual review are settled', async () => {
    const c = await connected();
    const job = (await enqueue(c)).json().id;
    const [account] = await sql`SELECT id FROM platform_accounts WHERE subject=${owner}`;
    const apply = () =>
      retentionCommand(sql, ['profiles', account!.id, c.agent_id, '--apply', '--agent-cleared']);
    await sql`UPDATE platform_agents SET disabled_at=now()-interval '350 hours' WHERE id=${c.agent_id}`;
    expect(await apply()).toMatchObject({ profiles: 0 });
    await sql`UPDATE platform_jobs SET state='cancelled' WHERE id=${job}`;
    const id = randomUUID();
    await sql`INSERT INTO platform_actions(id,organization_id,connection_id,agent_id,token_hash,installation,policy_version,idempotency_key,action,repo,issue,digest,state,expires_at)
      VALUES (${id},${org.organization_id},${c.id},${c.agent_id},'token','123:11',1,${id},'github:comment','example/fixture',1,'digest','manual_review',now())`;
    await sql`INSERT INTO platform_action_reviews(action_id,reviewer,outcome,evidence) VALUES(${id},${owner},'inconclusive','first review')`;
    expect(await apply()).toMatchObject({ profiles: 0 });
    await sql`INSERT INTO platform_action_reviews(action_id,reviewer,outcome,evidence) VALUES(${id},${owner},'confirmed','final review')`;
    expect(await apply()).toMatchObject({ profiles: 1 });
    expect(await sql`SELECT id FROM platform_action_reviews WHERE action_id=${id}`).toHaveLength(2);
  });

  it('expires only settled owner lifecycle history and skips locked entries', async () => {
    const { agent_id: id } = await connected();
    const second = await connected();
    await sql`UPDATE platform_agent_audit SET occurred_at=now()-interval '721 hours'`;
    await sql`INSERT INTO platform_agent_audit(agent_id,event,occurred_at) VALUES
      (${id},'paused',now()-interval '720 hours'),(${id},'resumed',now()-interval '719 hours'),
      (${id},'unclassified',now()-interval '721 hours')`;
    const apply = () =>
      agentAuditRetention(sql, owner, id, { mode: 'apply', hold: false, batch: 1 });
    await expect(agentAuditRetention(sql, owner, id, { mode: 'apply' })).rejects.toThrow('hold');
    await expect(agentAuditRetention(sql, owner, id, { batch: 501 })).rejects.toThrow('batch');
    expect(await agentAuditRetention(sql, stranger, id, { mode: 'apply', hold: false })).toEqual({
      applied: true,
      events: 0,
    });
    expect(await agentAuditRetention(sql, owner, id)).toEqual({ applied: false, events: 2 });
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM platform_agent_audit WHERE agent_id=${id} AND event='registered' FOR UPDATE`;
      expect(await apply()).toEqual({ applied: true, events: 1 });
      expect(await apply()).toEqual({ applied: true, events: 0 });
    });
    expect(await apply()).toEqual({ applied: true, events: 1 });
    expect(
      (await get('/agents/' + id + '/audit', ownerToken))
        .json()
        .items.map((row: { event: string }) => row.event),
    ).toEqual(['unclassified', 'resumed', 'connection_granted']);
    expect(
      await sql`SELECT id FROM platform_agent_audit WHERE agent_id=${second.agent_id}`,
    ).toHaveLength(2);
    expect(await sql`SELECT id FROM platform_connections`).toHaveLength(2);
  });

  it('preserves lifecycle history while work is outstanding and for 30 days after resolution', async () => {
    const c = await connected();
    await sql`UPDATE platform_agent_audit SET occurred_at=now()-interval '721 hours'`;
    const apply = () => agentAuditRetention(sql, owner, c.agent_id, { mode: 'apply', hold: false });
    expect((await enqueue(c)).statusCode).toBe(202);
    await sql`UPDATE platform_jobs SET created_at=now()-interval '722 hours' WHERE agent_id=${c.agent_id}`;
    expect((await apply()).events).toBe(0);
    await runPlatformJobOnce(sql, runtime);
    expect((await apply()).events).toBe(0);
    await sql`UPDATE platform_jobs SET finished_at=now()-interval '720 hours' WHERE agent_id=${c.agent_id}`;
    expect((await apply()).events).toBe(1);
  });

  it('protects agent history during disputed actions and recent resolutions', async () => {
    for (const state of ['manual_review', 'verified']) {
      const c = await connected(5, ['github:comment']);
      const id = randomUUID();
      await sql`UPDATE platform_agent_audit SET occurred_at=now()-interval '721 hours' WHERE agent_id=${c.agent_id}`;
      await sql`INSERT INTO platform_actions(id,agent_id,organization_id,connection_id,token_hash,installation,idempotency_key,action,repo,issue,body,digest,state,expires_at,policy_version,created_at)
        VALUES(${id},${c.agent_id},${org.organization_id},${c.id},'fixture','123:11',${id},'github:comment','acme/docs',42,'test','digest',${state},now(),1,now()-${state === 'verified' ? 722 : 1}*interval '1 hour')`;
      expect(
        (await agentAuditRetention(sql, owner, c.agent_id, { mode: 'apply', hold: false })).events,
      ).toBe(0);
    }
  });

  it('expires only closed grant history in the reviewed workspace', async () => {
    const first = await connected();
    const sibling = await connected(5, ['research:run'], undefined, first.agent_id, other);
    const active = await connected(5, ['research:run'], undefined, first.agent_id);
    await sql`UPDATE platform_connections SET created_at=now()-interval '800 hours'`;
    await sql`UPDATE platform_connections SET revoked_at=now()-interval '721 hours' WHERE id IN (${first.id},${sibling.id})`;
    await sql`UPDATE platform_agent_audit SET occurred_at=now()-interval '721 hours'`;
    const run = () =>
      connectionAuditRetention(sql, owner, first.agent_id, org.organization_id, {
        mode: 'apply',
        hold: false,
        workspaceHold: false,
        batch: 1,
      });
    await expect(
      connectionAuditRetention(sql, owner, first.agent_id, org.organization_id, {
        mode: 'apply',
        hold: false,
      }),
    ).rejects.toThrow('hold');
    await expect(
      connectionAuditRetention(sql, owner, first.agent_id, org.organization_id, {
        mode: 'apply',
        workspaceHold: false,
      }),
    ).rejects.toThrow('hold');
    expect(
      (await connectionAuditRetention(sql, stranger, first.agent_id, org.organization_id)).events,
    ).toBe(0);
    await expect(connectionAuditRetention(sql, owner, first.agent_id, '')).rejects.toThrow(
      'Workspace',
    );
    expect(await connectionAuditRetention(sql, owner, first.agent_id, org.organization_id)).toEqual(
      { applied: false, events: 2 },
    );
    expect((await run()).events).toBe(1);
    expect((await run()).events).toBe(1);
    expect((await run()).events).toBe(0);
    expect(
      await sql`SELECT id FROM platform_agent_audit WHERE connection_id=${sibling.id}`,
    ).toHaveLength(2);
    expect(
      await sql`SELECT id FROM platform_agent_audit WHERE connection_id=${active.id}`,
    ).toHaveLength(1);
    expect(await sql`SELECT id FROM platform_agent_audit WHERE connection_id IS NULL`).toHaveLength(
      1,
    );
    expect(
      await sql`SELECT id FROM platform_connections WHERE revoked_at IS NOT NULL`,
    ).toHaveLength(2);
  });

  it('holds grant evidence for pending work and recently finished work', async () => {
    const c = await connected();
    expect((await enqueue(c)).statusCode).toBe(202);
    await sql`UPDATE platform_connections SET created_at=now()-interval '800 hours',expires_at=now()-interval '721 hours' WHERE id=${c.id}`;
    await sql`UPDATE platform_agent_audit SET occurred_at=now()-interval '800 hours'`;
    const run = () =>
      connectionAuditRetention(sql, owner, c.agent_id, org.organization_id, {
        mode: 'apply',
        hold: false,
        workspaceHold: false,
      });
    expect((await run()).events).toBe(0);
    await runPlatformJobOnce(sql, runtime);
    expect((await run()).events).toBe(0);
    await sql`UPDATE platform_jobs SET created_at=now()-interval '750 hours',finished_at=now()-interval '722 hours'`;
    expect((await run()).events).toBe(1);
  });

  it('isolates agent history and pauses new research without resetting quota', async () => {
    const c = await connected();
    const path = '/agents/' + c.agent_id;
    expect((await get(path, strangerToken)).statusCode).toBe(404);
    expect((await get(path + '/metrics', ownerToken)).json()).toMatchObject({
      success_rate: null,
      allowed: 0,
    });
    expect((await enqueue(c)).statusCode).toBe(202);
    await runPlatformJobOnce(sql, runtime);
    expect((await get(path + '/metrics?days=7', ownerToken)).json()).toMatchObject({
      allowed: 1,
      succeeded: 1,
      success_rate: 1,
      verified_research: 1,
    });
    expect((await get(path + '/activity', ownerToken)).json().items).toHaveLength(1);
    expect((await post(path + '/pause', strangerToken)).statusCode).toBe(404);
    expect((await post(path + '/pause', ownerToken)).statusCode).toBe(200);
    expect((await enqueue(c)).statusCode).toBe(403);
    expect((await post(path + '/resume', ownerToken)).statusCode).toBe(200);
    expect((await enqueue(c)).statusCode).toBe(202);
  });

  it('limits team reads separately from navigation and other owners', async () => {
    const { organization_id: id } = (
      await post('/organizations', ownerToken, { name: 'Team' })
    ).json();
    const path = '/organizations/' + id + '/team';
    expect((await get(path, ownerToken)).statusCode).toBe(200);
    // Seed the current minute twice at most if the clock rolls over during the request.
    let status = 0;
    for (let attempt = 0; attempt < 2 && status !== 429; attempt++) {
      await sql`UPDATE rate_buckets SET count=30,window_start=date_trunc('minute',now()) WHERE subject=${'roster:' + owner}`;
      status = (await get(path, ownerToken)).statusCode;
    }
    expect(status).toBe(429);
    expect((await get('/organizations', ownerToken)).statusCode).toBe(200);
    expect((await get(path, strangerToken)).statusCode).toBe(404);
  });
  it('binds invitations to an account and workspace and revokes access on removal', async () => {
    const { organization_id: id, api_key } = (
      await post('/organizations', ownerToken, { name: 'Team' })
    ).json();
    const path = '/organizations/' + id + '/team';
    const account = (await get('/organizations', strangerToken)).json().account_id;
    const creator = (await get('/organizations', ownerToken)).json().account_id;
    const invite = async () =>
      (await post(path, ownerToken, { action: 'invite', account, role: 'admin' })).json().token;
    expect((await get(path, api_key)).statusCode).toBe(401);
    const expired = await invite();
    expect(expired).toHaveLength(43);
    const listing = await get(path, ownerToken);
    expect(listing.body).not.toContain(expired);
    expect(listing.body).not.toContain(sha256(expired));
    await sql`UPDATE platform_invitations SET expires_at=now() WHERE token_hash=${sha256(expired)}`;
    const accept = (token: string, who = strangerToken, url = path) =>
      post(url, who, { action: 'accept', token });
    expect((await accept(expired)).statusCode).toBe(404);
    const cancelled = await invite();
    const invitation = (await get(path, ownerToken)).json().invitations[0].id;
    expect((await post(path, ownerToken, { action: 'cancel', invitation })).statusCode).toBe(200);
    expect((await accept(cancelled)).statusCode).toBe(404);
    const token = await invite();
    expect((await accept(token, ownerToken)).statusCode).toBe(404);
    expect(
      (await accept(token, strangerToken, '/organizations/' + other.organization_id + '/team'))
        .statusCode,
    ).toBe(404);
    expect((await post(path, strangerToken, { action: 'preview', token })).json()).toMatchObject({
      name: 'Team',
      role: 'admin',
    });
    expect(
      (await Promise.all([accept(token), accept(token)])).map((r) => r.statusCode).sort(),
    ).toEqual([200, 404]);
    const session = (await post('/organizations/' + id + '/session', strangerToken)).json().token;
    const remove = { action: 'remove', account: creator };
    const attempts = await Promise.all([
      post(path, strangerToken, remove),
      post(path, ownerToken, remove),
      post(path, ownerToken, { ...remove, action: 'change', role: 'member' }),
      post(path, strangerToken, { action: 'remove', account }),
    ]);
    expect(attempts.map((r) => r.statusCode)).toEqual([403, 403, 403, 403]);
    expect(
      (await post(path, ownerToken, { action: 'change', account, role: 'member' })).statusCode,
    ).toBe(200);
    expect((await get(path, strangerToken)).statusCode).toBe(404);
    expect((await get('/organization/activity', session)).statusCode).toBe(403);
    expect((await post(path, ownerToken, { action: 'remove', account })).statusCode).toBe(200);
    expect((await accept(token)).statusCode).toBe(404);
    expect((await accept(await invite())).statusCode).toBe(200);
    expect((await get('/events', session)).statusCode).toBe(401);
    expect(await sql`SELECT allowed FROM platform_team_history WHERE NOT allowed`).toHaveLength(4);
    expect(
      await sql`SELECT allowed FROM platform_team_history WHERE operation='remove' AND allowed`,
    ).toHaveLength(1);
  });

  it('limits delegated admins to ordinary teammates and cancels their invitations on demotion', async () => {
    const { organization_id: id } = (
      await post('/organizations', ownerToken, { name: 'Delegation' })
    ).json();
    const path = '/organizations/' + id + '/team';
    const adminId = (await get('/organizations', strangerToken)).json().account_id;
    await sql`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${id},${stranger},'admin')`;
    const guest = randomUUID(),
      session = randomBytes(32).toString('base64url');
    const [acct] = await sql`INSERT INTO platform_accounts(subject) VALUES (${guest}) RETURNING id`;
    await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES (${sha256(session)},${guest},now()+interval '1 hour')`;
    const account = acct!.id;
    const invite = { action: 'invite', account, role: 'member' };
    expect((await post(path, strangerToken, { ...invite, role: 'admin' })).statusCode).toBe(403);
    const token = (await post(path, strangerToken, invite)).json().token;
    expect((await post(path, session, { action: 'accept', token })).statusCode).toBe(200);
    expect(
      (await post(path, strangerToken, { action: 'change', account, role: 'admin' })).statusCode,
    ).toBe(403);
    expect((await post(path, strangerToken, { action: 'remove', account })).statusCode).toBe(200);
    const stale = (await post(path, strangerToken, invite)).json().token;
    for (const role of ['member', 'admin']) {
      expect(
        (await post(path, ownerToken, { action: 'change', account: adminId, role })).statusCode,
      ).toBe(200);
    }
    expect((await post(path, session, { action: 'accept', token: stale })).statusCode).toBe(404);
    expect((await get(path, ownerToken)).json().invitations).toHaveLength(0);
  });
  it('reserves only four additional seats during concurrent team invitations', async () => {
    const { organization_id: id } = (
      await post('/organizations', ownerToken, { name: 'Seats' })
    ).json();
    const accounts =
      await sql`INSERT INTO platform_accounts(subject) SELECT gen_random_uuid()::text FROM generate_series(1,5) RETURNING id,subject`;
    const responses = await Promise.all(
      accounts.map((a) =>
        post('/organizations/' + id + '/team', ownerToken, {
          action: 'invite',
          account: a.id,
          role: 'member',
        }),
      ),
    );
    expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 200, 200, 200, 409]);
    const acceptances = await Promise.all(
      responses.map(async (response, i) => {
        if (response.statusCode !== 200) return [];
        const session = randomBytes(32).toString('base64url');
        await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES (${sha256(session)},${accounts[i]!.subject},now()+interval '1 hour')`;
        const accept = () =>
          post('/organizations/' + id + '/team', session, {
            action: 'accept',
            token: response.json().token,
          });
        return Promise.all([accept(), accept()]);
      }),
    );
    for (const pair of acceptances.filter((pair) => pair.length)) {
      expect(pair.map((result) => result.statusCode).sort()).toEqual([200, 404]);
    }
    expect(
      await sql`SELECT subject FROM platform_memberships WHERE organization_id=${id}`,
    ).toHaveLength(5);
    expect(
      await sql`SELECT id FROM platform_invitations WHERE organization_id=${id} AND accepted_at IS NOT NULL`,
    ).toHaveLength(4);
  });

  it.each([
    [3, 3],
    [25, 20],
  ])('bounds concurrent proposals for a %i-call connection', async (max, expected) => {
    vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'true')
      .stubEnv('ONLEASH_GITHUB_APP_ID', '123')
      .stubEnv('ONLEASH_GITHUB_PRIVATE_KEY', githubKey);
    try {
      await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id) VALUES (${org.organization_id},123,11,'acme/docs',1)`;
      const c = await connected(max, ['github:repo'], 'github:acme/docs');
      const submit = (key: string) =>
        post(
          '/actions',
          org.api_key,
          { connection_id: c.id, access_token: c.token, action: 'github:repo', repo: 'acme/docs' },
          key,
        );
      const keys = Array.from({ length: expected + 3 }, () => randomUUID());
      const results = await Promise.all(keys.map(submit));
      expect(results.filter((r) => r.statusCode === 202)).toHaveLength(expected);
      expect(
        results.filter((r) => r.statusCode === 429 && r.json().error.code === 'pending_limit'),
      ).toHaveLength(3);
      const first = results.findIndex((r) => r.statusCode === 202);
      expect((await submit(keys[first]!)).json().id).toBe(results[first]!.json().id);
      expect(await sql`SELECT id FROM platform_actions WHERE connection_id=${c.id}`).toHaveLength(
        expected,
      );
      expect(
        await sql`SELECT operation_id FROM platform_execution_usage WHERE organization_id=${org.organization_id}`,
      ).toHaveLength(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  async function handover() {
    const { organization_id: id, api_key } = (
      await post('/organizations', ownerToken, { name: 'Transfer' })
    ).json();
    const account = (await get('/organizations', strangerToken)).json().account_id;
    await sql`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${id},${stranger},'member')`;
    const path = '/organizations/' + id;
    const offer = () => post(path + '/transfer', ownerToken, { action: 'offer', account });
    const act = (action: string, transfer: string, who = strangerToken) =>
      post(path + '/transfer', who, { action, id: transfer });
    const stale = async (token: string, minutes: number) => {
      await sql`UPDATE platform_sessions SET created_at=clock_timestamp()-${minutes}*interval '1 minute' WHERE token_hash=${sha256(token)}`;
    };
    return { id, path, api_key, offer, act, stale, account };
  }
  it('requires two fresh proofs and consumes an ownership offer once, cutting all old credentials', async () => {
    const { id, path, api_key, offer, act, stale, account } = await handover();
    const keySession = (await post('/organization/session', api_key)).json().token;
    const human = (await post(path + '/session', ownerToken)).json().token;
    expect(
      (await post(path + '/transfer', strangerToken, { action: 'offer', account })).statusCode,
    ).toBe(404);
    await stale(ownerToken, 5);
    expect((await offer()).statusCode).toBe(403);
    expect((await post(path + '/key', ownerToken)).statusCode).toBe(403);
    expect((await post(path + '/key', ownerToken, { action: 'revoke' })).statusCode).toBe(403);
    expect((await get('/events', api_key)).statusCode).toBe(200);
    await stale(ownerToken, 0);
    const transfer = (await offer()).json().id;
    expect(transfer).toBeTruthy();
    expect((await offer()).statusCode).toBe(409);
    expect((await get('/organizations', strangerToken)).json().transfers[0].id).toBe(transfer);
    expect((await act('accept', transfer, ownerToken)).statusCode).toBe(404);
    expect((await act('accept', transfer, keySession)).statusCode).toBe(401);
    await stale(strangerToken, 6);
    expect((await act('accept', transfer)).statusCode).toBe(403);
    await stale(strangerToken, 0);
    const pair = await Promise.all([act('accept', transfer), act('accept', transfer)]);
    expect(pair.map((r) => r.statusCode).sort()).toEqual([200, 404]);
    expect(
      await sql`SELECT subject,role FROM platform_memberships WHERE organization_id=${id} ORDER BY role`,
    ).toEqual([
      { subject: owner, role: 'member' },
      { subject: stranger, role: 'owner' },
    ]);
    for (const token of [api_key, human, keySession])
      expect((await get('/events', token)).statusCode).toBe(401);
    expect((await post(path + '/key', ownerToken)).statusCode).toBe(404);
    const key = (await post(path + '/key', strangerToken)).json().api_key;
    expect((await get('/events', key)).statusCode).toBe(200);
    const session = (await post('/organization/session', key)).json().token;
    const revoked = await post(path + '/key', strangerToken, { action: 'revoke' });
    expect(revoked.json()).toEqual({ revoked: true });
    expect((await get('/events', key)).statusCode).toBe(401);
    expect((await get('/events', session)).statusCode).toBe(401);
    const history = await get(path + '/team', strangerToken);
    expect(history.body).not.toContain(key);
    expect(history.body).toContain('transfer_accept');
  });
  it('invalidates cancelled, declined, expired and removed-recipient offers', async () => {
    const { id, path, act, offer, account } = await handover();
    for (const action of ['cancel', 'decline', 'expire', 'remove']) {
      const transfer = (await offer()).json().id;
      expect(transfer).toBeTruthy();
      if (action === 'expire')
        await sql`UPDATE platform_transfers SET expires_at=now() WHERE id=${transfer}`;
      else if (action === 'remove')
        expect((await post(path + '/team', ownerToken, { action, account })).statusCode).toBe(200);
      else
        expect(
          (await act(action, transfer, action === 'cancel' ? ownerToken : strangerToken))
            .statusCode,
        ).toBe(200);
      expect((await act('accept', transfer)).statusCode).toBe(404);
      expect(
        await sql`SELECT subject FROM platform_memberships WHERE role='owner' AND organization_id=${id}`,
      ).toEqual([{ subject: owner }]);
    }
  });
  it('serializes ownership acceptance with creation at the three-workspace limit', async () => {
    const { offer, act } = await handover();
    for (const name of ['First', 'Second'])
      expect((await post('/organizations', strangerToken, { name })).statusCode).toBe(201);
    const transfer = (await offer()).json().id;
    const responses = await Promise.all([
      act('accept', transfer),
      post('/organizations', strangerToken, { name: 'Third' }),
    ]);
    expect(responses.filter((r) => r.statusCode === 409)).toHaveLength(1);
    expect(
      await sql`SELECT organization_id FROM platform_memberships WHERE subject=${stranger} AND role='owner'`,
    ).toHaveLength(3);
  });

  it('releases legacy archived bindings and retains consent and linked proposals', async () => {
    const c = await connected();
    const scope = org.organization_id;
    const seed = async (
      installation: number,
      hours: number | null,
      consent = true,
      workspace = scope,
    ) => {
      const [row] =
        await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,authorized_by,revoked_at)
        VALUES(${workspace},123,${installation},'acme/first',1,${consent ? owner : null},now()-${hours}::int*interval '1 hour') RETURNING id`;
      return row!.id as string;
    };
    const active = await seed(11, null),
      legacy = await seed(12, 336, false),
      fresh = await seed(13, 335, false),
      consent = await seed(14, 719),
      old = await seed(15, 720),
      linked = await seed(16, 800),
      foreign = await seed(17, 800, true, other.organization_id);
    const proposal = randomUUID();
    await sql`INSERT INTO platform_actions(id,organization_id,connection_id,agent_id,token_hash,installation,policy_version,idempotency_key,action,repo,issue,digest,state,expires_at)
        VALUES (${proposal},${scope},${c.id},${c.agent_id},'token',${'123:16:' + linked + ':1'},1,${proposal},'github:issue','acme/first',1,'digest','unknown',now())`;
    const apply = () =>
      retentionCommand(sql, ['bindings', scope, '--apply', '--workspace-cleared']);
    await expect(retentionCommand(sql, ['bindings', scope, '--apply'])).rejects.toThrow('Usage');
    expect(await retentionCommand(sql, ['bindings', scope])).toEqual({
      applied: false,
      revoked: 0,
      expired: 2,
    });
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM platform_github_bindings WHERE id=${old} FOR UPDATE`;
      expect(await apply()).toEqual({ applied: true, revoked: 0, expired: 1 });
    });
    expect(await sql`SELECT id FROM platform_github_bindings WHERE id=${legacy}`).toHaveLength(0);
    expect(await apply()).toEqual({ applied: true, revoked: 0, expired: 1 });
    expect(
      await sql`SELECT id FROM platform_github_bindings WHERE id IN ${sql([active, fresh, consent, linked, foreign])}`,
    ).toHaveLength(5);
    await sql`UPDATE organizations SET disabled=true WHERE id=${scope}`;
    expect(await apply()).toEqual({ applied: true, revoked: 0, expired: 0 });
    await sql`UPDATE organizations SET archived_at=now() WHERE id=${scope}`;
    expect(await apply()).toEqual({ applied: true, revoked: 1, expired: 0 });
    expect(await apply()).toEqual({ applied: true, revoked: 0, expired: 0 });
    expect(
      await sql`SELECT id FROM platform_github_bindings WHERE id=${active} AND revoked_at IS NOT NULL`,
    ).toHaveLength(1);
  });

  it('retires archived names and inactive memberships while keeping owner history', async () => {
    const { path } = await teamFixture();
    const scope = org.organization_id;
    const apply = () =>
      retentionCommand(sql, ['archives', scope, '--apply', '--workspace-cleared']);
    const empty = { applied: true, names: 0, memberships: 0 };
    await sql`INSERT INTO platform_memberships(organization_id,subject,role) VALUES(${other.organization_id},${owner},'admin')`;
    await expect(retentionCommand(sql, ['archives', scope, '--apply'])).rejects.toThrow('Usage');
    expect(await apply()).toEqual(empty);
    const settings = '/organizations/' + scope + '/settings';
    expect(
      (await post(settings, strangerToken, { action: 'archive', name: 'Organizer' })).statusCode,
    ).toBe(200);
    await sql`UPDATE organizations SET archived_at=now()-interval '335 hours' WHERE id=${scope}`;
    expect(await apply()).toEqual(empty);
    await sql`UPDATE organizations SET archived_at=now()-interval '336 hours' WHERE id=${scope}`;
    expect(await retentionCommand(sql, ['archives', scope])).toEqual({
      applied: false,
      names: 1,
      memberships: 1,
    });
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM organizations WHERE id=${scope} FOR UPDATE`;
      expect(await apply()).toEqual(empty);
    });
    await sql`INSERT INTO platform_github_setup(state_hash,organization_id,actor,app_id,app_slug,expires_at)
      VALUES('pending',${scope},${owner},123,'fixture',now()+interval '5 minutes')`;
    expect(await apply()).toEqual({ ...empty, names: 1 });
    expect(
      await sql`SELECT state_hash FROM platform_github_setup WHERE organization_id=${scope}`,
    ).toHaveLength(1);
    await sql`DELETE FROM platform_github_setup WHERE organization_id=${scope}`;
    expect(await apply()).toEqual({ ...empty, memberships: 1 });
    expect(await apply()).toEqual(empty);
    expect((await get('/organizations', strangerToken)).json().archived).toMatchObject([
      { organization_id: scope, name: 'Archived workspace ' + scope.slice(0, 8) },
    ]);
    expect((await get(path, strangerToken)).json().history.items).toMatchObject([
      { operation: 'workspace_archive' },
    ]);
    expect((await get(path, ownerToken)).statusCode).toBe(404);
    expect(await sql`SELECT role FROM platform_memberships WHERE subject=${owner}`).toMatchObject([
      { role: 'admin' },
    ]);
  });

  it('archives only a confirmed workspace, blocks grants and dispatch, and preserves owner-only history', async () => {
    await teamFixture();
    await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id)
      VALUES (${org.organization_id},123,11,'acme/first',1),(${other.organization_id},123,22,'acme/second',2)`;
    await sql`INSERT INTO platform_github_setup(state_hash,organization_id,actor,app_id,app_slug,expires_at)
      VALUES('pending',${org.organization_id},${stranger},123,'fixture',now()+interval '5 minutes')`;
    const activeBindings = () =>
      sql`SELECT installation_id::int AS id FROM platform_github_bindings WHERE revoked_at IS NULL ORDER BY id`;
    const path = '/organizations/' + org.organization_id;
    const c = await connected();
    const job = (await enqueue(c)).json();
    const session = (await post(path + '/session', strangerToken)).json().token;
    const settings = path + '/settings';
    const rename = { action: 'rename', name: 'Renamed' };
    expect((await post(settings, ownerToken, rename)).statusCode).toBe(404);
    expect((await post(settings, strangerToken, rename)).statusCode).toBe(200);
    expect(
      (await post(settings, strangerToken, { action: 'archive', name: 'Organizer' })).statusCode,
    ).toBe(409);
    expect((await get('/organization/context', session)).json().name).toBe('Renamed');
    expect(await activeBindings()).toMatchObject([{ id: 11 }, { id: 22 }]);
    expect(
      await sql`SELECT state_hash FROM platform_github_setup WHERE organization_id=${org.organization_id}`,
    ).toHaveLength(1);
    expect(
      (await post(settings, strangerToken, { action: 'archive', name: 'Renamed' })).statusCode,
    ).toBe(200);
    expect(await activeBindings()).toMatchObject([{ id: 22 }]);
    expect(
      await sql`SELECT state_hash FROM platform_github_setup WHERE organization_id=${org.organization_id}`,
    ).toHaveLength(0);
    expect(
      await sql`SELECT id FROM platform_github_bindings WHERE installation_id=11 AND revoked_at IS NOT NULL`,
    ).toHaveLength(1);
    const replacement = await createOrganization(sql, 'Replacement');
    await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id)
      VALUES (${replacement.organization_id},123,11,'acme/first',1)`;
    expect((await get('/events', session)).statusCode).toBe(401);
    expect((await get('/events', org.api_key)).statusCode).toBe(401);
    expect((await get('/events', other.api_key)).statusCode).toBe(200);
    expect((await post(path + '/session', strangerToken)).statusCode).toBe(404);
    expect((await post('/owner/connections/' + c.id + '/token', ownerToken)).statusCode).toBe(404);
    await runPlatformJobOnce(sql, runtime);
    expect(runtime.execute).not.toHaveBeenCalled();
    expect(await sql`SELECT state FROM platform_jobs WHERE id=${job.id}`).toEqual([
      { state: 'cancelled' },
    ]);
    expect((await get('/organizations', strangerToken)).json()).toMatchObject({
      items: [],
      archived: [{ name: 'Renamed' }],
    });
    expect((await get(path + '/team', ownerToken)).statusCode).toBe(404);
    expect((await get(path + '/team', strangerToken)).json()).toMatchObject({
      archived: true,
      members: [],
      invitations: [],
      history: { items: [{ operation: 'workspace_archive' }, { operation: 'workspace_rename' }] },
    });
  });
  it('serializes creation at three owned workspaces and isolates keys and sessions', async () => {
    const responses = await Promise.all(
      ['One', 'Two', 'Three', 'Four'].map((name) => post('/organizations', ownerToken, { name })),
    );
    expect(responses.map((r) => r.statusCode).sort()).toEqual([201, 201, 201, 409]);
    const listed = (await get('/organizations', ownerToken)).json().items;
    expect(listed).toHaveLength(3);
    for (const r of responses.filter((r) => r.statusCode === 201)) {
      const { organization_id, name } = r.json();
      expect(listed).toContainEqual({ organization_id, name, role: 'owner' });
    }
    const created = responses.find((r) => r.statusCode === 201)!.json();
    await expect(
      sql`INSERT INTO platform_memberships(organization_id,subject,role)
          VALUES (${created.organization_id},${owner},'admin')`,
    ).rejects.toMatchObject({ code: '23505' });
    await expect(
      sql`INSERT INTO platform_memberships(organization_id,subject,role)
          VALUES (${created.organization_id},${stranger},'unknown')`,
    ).rejects.toMatchObject({ code: '23514' });
    expect((await get('/organizations', strangerToken)).json().items).toEqual([]);
    expect(
      (await post(`/organizations/${created.organization_id}/session`, strangerToken)).statusCode,
    ).toBe(404);
    const session = (
      await post(`/organizations/${created.organization_id}/session`, ownerToken)
    ).json();
    const second = listed.find(
      (row: { organization_id: string }) => row.organization_id !== created.organization_id,
    );
    const sibling = (
      await post(`/organizations/${second.organization_id}/session`, ownerToken)
    ).json();
    expect((await get('/events', session.token)).statusCode).toBe(200);
    const rotated = (
      await post(`/organizations/${created.organization_id}/key`, ownerToken)
    ).json();
    expect(rotated.api_key).not.toBe(created.api_key);
    expect((await get('/events', created.api_key)).statusCode).toBe(401);
    expect((await get('/events', session.token)).statusCode).toBe(401);
    expect((await get('/events', rotated.api_key)).statusCode).toBe(200);
    expect((await get('/events', sibling.token)).statusCode).toBe(200);
    await sql`UPDATE platform_memberships SET role='member' WHERE organization_id=${second.organization_id}`;
    expect((await get('/events', sibling.token)).statusCode).toBe(200);
    expect((await get('/organization/activity', sibling.token)).statusCode).toBe(403);
    expect(
      (await post(`/organizations/${second.organization_id}/key`, ownerToken)).statusCode,
    ).toBe(404);
    expect(
      (await post(`/organizations/${created.organization_id}/key`, strangerToken)).statusCode,
    ).toBe(404);
  });
  it('rechecks custom permissions on existing sessions and records changes', async () => {
    const id = org.organization_id;
    const path = '/organizations/' + id + '/team';
    await sql`INSERT INTO platform_memberships(organization_id,subject,role)
      VALUES (${id},${owner},'owner'),(${id},${stranger},'member'),
             (${other.organization_id},${owner},'owner')`;
    const account = (await get('/organizations', strangerToken)).json().account_id;
    const { token } = (await post('/organizations/' + id + '/session', strangerToken)).json();
    const activity = async () => (await get('/organization/activity', token)).statusCode;
    const team = async () => (await get(path, ownerToken)).json();
    const change = async (payload: object, status = 200) => {
      const res = await post(path, ownerToken, payload);
      expect(res.statusCode, res.body).toBe(status);
    };
    const definition = {
      name: 'Auditor',
      manage_events: false,
      read_activity: true,
      revoke_connections: false,
    };
    const create = { action: 'create_role', ...definition };
    vi.stubEnv('ONLEASH_CUSTOM_ROLES', 'false');
    try {
      await change(create, 403);
      vi.stubEnv('ONLEASH_CUSTOM_ROLES', 'true');
      expect((await post(path, strangerToken, create)).statusCode).toBe(403);
      await change(create);
      const [role] = (await team()).custom_roles;
      expect(await activity()).toBe(403);
      const assign = {
        action: 'assign_role',
        account,
        previous: null,
        id: role.id,
        revision: role.revision,
      };
      expect(
        (await post('/organizations/' + other.organization_id + '/team', ownerToken, assign))
          .statusCode,
      ).toBe(409);
      await change(assign);
      expect(await activity()).toBe(200);
      expect((await get('/organization/usage-trends', token)).statusCode).toBe(403);
      vi.stubEnv('ONLEASH_CUSTOM_ROLES', 'false');
      expect(await activity()).toBe(403);
      vi.stubEnv('ONLEASH_CUSTOM_ROLES', 'true');
      const edit = { action: 'edit_role', ...role, read_activity: false };
      await change(edit);
      await change(edit, 409);
      expect(await activity()).toBe(403);
      const {
        custom_roles: [updated],
        history,
      } = await team();
      expect(history.items[0]).toMatchObject({
        operation: 'edit_role',
        allowed: true,
        role_change: { before: role, after: updated },
      });
      await change({ action: 'delete_role', id: updated.id, revision: updated.revision });
      expect((await team()).members).toContainEqual({
        account,
        role: 'member',
        custom_role_id: null,
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('delivers only consented quota alerts and drops pending deliveries on unsubscribe', async () => {
    const id = org.organization_id;
    await sql`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${id},${owner},'owner')`;
    const { token } = (await post('/organizations/' + id + '/session', ownerToken)).json();
    const endpoint = 'https://alerts.example.test/private/' + randomUUID();
    const send = vi.spyOn(egress, 'postWebhook').mockResolvedValue(204);
    vi.stubEnv('ONLEASH_NOTIFICATION_WEBHOOKS', JSON.stringify({ [id]: endpoint }));
    try {
      vi.stubEnv('ONLEASH_NOTIFICATION_TARGETS', JSON.stringify(notificationTargets()));
      const context = await get('/organization/context', token);
      expect(context.body).not.toContain(endpoint);
      const { notifications } = context.json();
      expect(notifications).toMatchObject({
        comments: 'off',
        executions: 'off',
        target: { host: 'alerts.example.test' },
      });
      const change = (
        topic: string,
        subscribe: boolean,
        version = notifications.target.version,
        auth = token,
      ) =>
        post('/organization/notifications', auth, {
          organization_id: id,
          topic,
          subscribe,
          version,
        });
      expect((await change('comments', true, sha256('old'))).statusCode).toBe(409);
      expect((await change('comments', true, undefined, org.api_key)).statusCode).toBe(403);
      for (const topic of ['comments', 'executions']) {
        const result = await change(topic, true);
        expect(result.statusCode, result.body).toBe(200);
        expect(result.json().notifications[topic]).toBe('on');
      }
      await sql`INSERT INTO platform_execution_usage(organization_id,operation_id,kind,charged_at)
        SELECT ${id},gen_random_uuid(),CASE WHEN i<${plan.dailyComments} THEN 'comment' ELSE 'read' END,now()
        FROM generate_series(1,${plan.dailyExecutions - 1}) i`;
      const operation = randomUUID();
      const reserve = () => sql.begin((tx) => reserveExecution(tx, id, operation, 'comment'));
      expect(await reserve()).toBe(true);
      expect((await change('executions', false)).json().notifications.executions).toBe('off');
      expect(await deliverNotification(sql)).toBe(true);
      expect(await reserve()).toBe(true);
      expect(await deliverNotification(sql)).toBe(false);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith(
        endpoint,
        JSON.stringify({ event: 'daily_limit_reached', limit: 'comments' }),
        expect.any(String),
      );
    } finally {
      send.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('returns only workspace daily aggregates including empty UTC days', async () => {
    const path = '/organization/usage-trends';
    const id = org.organization_id;
    await sql`UPDATE organizations SET created_at=now()-interval '10 days' WHERE id=${id}`;
    await sql`INSERT INTO platform_execution_usage(organization_id,operation_id,kind,charged_at)
      VALUES (${id},gen_random_uuid(),'read',now()-interval '7 days'),
             (${id},gen_random_uuid(),'research',now()-interval '6 days'),
             (${id},gen_random_uuid(),'comment',now()),
             (${other.organization_id},gen_random_uuid(),'read',now())`;
    vi.stubEnv('ONLEASH_WORKSPACE_ANALYTICS', 'false');
    try {
      expect((await get(path, org.api_key)).statusCode).toBe(404);
      vi.stubEnv('ONLEASH_WORKSPACE_ANALYTICS', 'true');
      const response = await get(path, org.api_key);
      expect(response.statusCode, response.body).toBe(200);
      const empty = {
        date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        partial: false,
        reads: 0,
        comments: 0,
        research: 0,
      };
      expect(response.json()).toEqual({
        organization_id: id,
        days: [
          { ...empty, research: 1 },
          empty,
          empty,
          empty,
          empty,
          empty,
          { ...empty, partial: true, comments: 1 },
        ],
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(['owner', 'admin', 'member'] as const)(
    'enforces %s permissions on every workspace request',
    async (role) => {
      const id = org.organization_id;
      await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,allow_issues,allow_comments) VALUES (${id},123,11,'Samarth208P/Leash',1,true,true)`;
      const c = await connected(5, ['github:comment']);
      await sql`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${id},${stranger},${role})`;
      expect((await get('/organizations', strangerToken)).json().items).toEqual([
        { organization_id: id, name: 'Organizer', role },
      ]);
      const { token } = (await post(`/organizations/${id}/session`, strangerToken)).json();
      expect(token).toBeTruthy();
      expect((await get('/organization/context', token)).json()).toMatchObject({
        organization_id: id,
        role,
      });
      const events = (await get('/events', token)).json().items;
      expect(events).toHaveLength(1);
      const manager = role !== 'member';
      const { usage } = (await get('/organization/context', token)).json();
      if (manager)
        expect(usage).toMatchObject({
          executions: 0,
          comments: 0,
          remaining_executions: 50,
          remaining_comments: 10,
          agents: 1,
          members: 1,
        });
      else expect(usage).toBeUndefined();
      vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'true')
        .stubEnv('ONLEASH_GITHUB_APP_ID', '123')
        .stubEnv('LEASH_EXTERNAL_WORKER', 'true');
      try {
        const proposal = await post(
          '/actions',
          org.api_key,
          {
            action: 'github:comment',
            repo: 'Samarth208P/Leash',
            issue: 7,
            body: 'Fixture only',
            connection_id: c.id,
            access_token: c.token,
          },
          randomUUID(),
        );
        expect(proposal.statusCode, proposal.body).toBe(202);
        const { id: action, digest } = proposal.json();
        expect((await get('/actions/' + action, token)).statusCode).toBe(manager ? 200 : 403);
        const approve = '/owner/actions/' + action + '/approve';
        expect((await post(approve, token, { digest })).statusCode).toBe(401);
        expect((await post(approve, strangerToken, { digest })).statusCode).toBe(404);
        const decide = '/actions/' + action + '/decision';
        for (const decision of ['approve', 'reject']) {
          const input = { digest, decision };
          for (const credential of [token, org.api_key])
            expect((await post(decide, credential, input)).statusCode).toBe(401);
          const denied = await post(decide, strangerToken, input);
          expect(denied.statusCode).toBe(404);
          expect(denied.body).not.toContain(digest);
        }
        expect(await sql`SELECT state FROM platform_actions WHERE id=${action}`).toMatchObject([
          { state: 'pending' },
        ]);
        expect((await post(approve, ownerToken, { digest })).statusCode).toBe(200);
        expect((await post(decide, ownerToken, { digest, decision: 'reject' })).statusCode).toBe(
          409,
        );
      } finally {
        vi.unstubAllEnvs();
      }
      for (const path of ['/jobs', '/organization/connections', '/organization/activity']) {
        expect((await get(path, token)).statusCode).toBe(manager ? 200 : 403);
      }
      expect(
        (await app.inject({ method: 'GET', url: '/v1/agent-requests', headers: headers(token) }))
          .statusCode,
      ).toBe(manager ? 200 : 403);
      expect((await post('/connect-sessions', token)).statusCode).toBe(401);
      expect((await post('/events', token, {})).statusCode).toBe(manager ? 400 : 403);
      expect((await post(`/organization/connections/${c.id}/revoke`, token)).statusCode).toBe(
        manager ? 200 : 403,
      );
      expect((await post(`/events/${events[0].id}/close`, token)).statusCode).toBe(
        manager ? 200 : 403,
      );
      expect(
        (await post(`/organizations/${other.organization_id}/session`, strangerToken)).statusCode,
      ).toBe(404);
      expect((await post(`/organizations/${id}/key`, strangerToken)).statusCode).toBe(
        role === 'owner' ? 200 : 404,
      );
      await sql`DELETE FROM platform_memberships WHERE organization_id=${id} AND subject=${stranger}`;
      expect((await get('/events', token)).statusCode).toBe(401);
    },
  );
  it('binds a human dashboard session to its originating sign-in', async () => {
    const { organization_id } = (
      await post('/organizations', ownerToken, { name: 'Fixture' })
    ).json();
    const { token } = (await post(`/organizations/${organization_id}/session`, ownerToken)).json();
    expect((await get('/events', token)).statusCode).toBe(200);
    await sql`DELETE FROM platform_sessions WHERE token_hash=${sha256(ownerToken)}`;
    expect((await get('/events', token)).statusCode).toBe(401);
  });
  it('proves a managed key once for concurrent idempotent registration and rejects changed details', async () => {
    const key = randomUUID(),
      calls = await Promise.all([
        post('/agents/managed', ownerToken, { name: 'One' }, key),
        post('/agents/managed', ownerToken, { name: 'One' }, key),
      ]);
    expect(calls.map((r) => r.statusCode)).toEqual([201, 201]);
    expect(calls[0]!.json().id).toBe(calls[1]!.json().id);
    expect(runtime.provision).toHaveBeenCalledTimes(1);
    expect((await post('/agents/managed', ownerToken, { name: 'Different' }, key)).statusCode).toBe(
      409,
    );
    expect((await get('/agents', ownerToken)).json().items[0].managed).toBe(true);
  });
  it('reserves once across concurrent retries and publishes durable research with tenant isolation', async () => {
    const c = await connected(),
      key = randomUUID();
    const responses = await Promise.all([enqueue(c, key), enqueue(c, key)]);
    expect(responses.map((r) => r.statusCode)).toEqual([202, 202]);
    const job = responses[0]!.json();
    expect(job.id).toBe(responses[1]!.json().id);
    expect(
      (await sql`SELECT used_calls FROM platform_connections WHERE id=${c.id}`)[0]!.used_calls,
    ).toBe(1);
    expect((await get('/jobs/' + job.id, other.api_key)).statusCode).toBe(404);
    expect((await get('/owner/jobs', strangerToken)).json().items).toEqual([]);
    await runPlatformJobOnce(sql, runtime);
    const done = await post('/jobs/' + job.id + '/result', org.api_key, {
      connection_id: c.id,
      access_token: c.token,
    });
    expect(done.json().state).toBe('succeeded');
    expect(done.json().result.result).toBe('passed');
    expect((await get('/jobs/' + job.id, org.api_key)).json().result).toBeNull();
    expect((await get('/jobs', org.api_key)).json().items[0].result).toBeNull();
    expect((await get('/owner/jobs', ownerToken)).json().items).toHaveLength(1);
    await sql`UPDATE platform_connections SET revoked_at=now() WHERE id=${c.id}`;
    expect(
      (
        await post('/jobs/' + job.id + '/result', org.api_key, {
          connection_id: c.id,
          access_token: c.token,
        })
      ).statusCode,
    ).toBe(403);
    expect((await get('/jobs/' + job.id, org.api_key)).json().result).toBeNull();
  });
  it('rejects workspace credentials, wrong tenant, missing scope and external agents', async () => {
    const c = await connected();
    const data = { connection_id: c.id, access_token: c.token };
    const session = (await post('/organization/session', org.api_key)).json();
    expect((await post('/jobs', session.token, data, randomUUID())).statusCode).toBe(401);
    expect((await post('/jobs', other.api_key, data, randomUUID())).statusCode).toBe(404);
    const wrong = await connected(5, ['tasks:read']);
    expect((await enqueue(wrong)).statusCode).toBe(403);
    await sql`UPDATE platform_agents SET managed=false WHERE id=${c.agent_id}`;
    expect((await enqueue(c)).statusCode).toBe(403);
  });
  it('enforces concurrent quota before dispatch', async () => {
    const c = await connected(1);
    const responses = await Promise.all([enqueue(c), enqueue(c)]);
    expect(responses.map((r) => r.statusCode).sort()).toEqual([202, 403]);
    expect(runtime.execute).not.toHaveBeenCalled();
  });

  async function teamFixture() {
    const id = org.organization_id;
    await sql`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${id},${owner},'member'),(${id},${stranger},'owner')`;
    const account = (await get('/organizations', ownerToken)).json().account_id;
    const path = '/organizations/' + id + '/team';
    const remove = async () =>
      expect((await post(path, strangerToken, { action: 'remove', account })).statusCode).toBe(200);
    return { account, path, remove };
  }
  it('isolates revocation to one workspace and requires a new grant after rejoining', async () => {
    const { path, account, remove } = await teamFixture();
    const c = await connected();
    const job = (await enqueue(c)).json();
    const create = async (key: string) =>
      (
        await post('/events', key, {
          name: 'New event',
          description: 'Test resource',
          kind: 'task',
          resource: 'github:Samarth208P/Leash',
          expires_at: new Date(Date.now() + 3600000).toISOString(),
          roles: [{ name: 'Reader', permissions: ['research:run'], max_calls: 2 }],
        })
      ).json().id;
    const connect = (event_id: string) =>
      post('/connections', ownerToken, {
        agent_id: c.agent_id,
        event_id,
        role: 'Reader',
        max_calls: 1,
        consent: true,
      });
    const next = await create(org.api_key);
    const sibling = await connect(await create(other.api_key));
    expect(sibling.statusCode).toBe(201);
    const concurrent = await create(org.api_key);
    const [race] = await Promise.all([connect(concurrent), remove()]);
    expect([201, 403]).toContain(race.statusCode);
    expect(
      await sql`SELECT c.id FROM platform_connections c JOIN platform_events e ON e.id=c.event_id WHERE e.organization_id=${org.organization_id} AND c.revoked_at IS NULL`,
    ).toHaveLength(0);
    expect((await connect(next)).statusCode).toBe(403);
    expect(
      (await post('/owner/connections/' + sibling.json().connection_id + '/token', ownerToken))
        .statusCode,
    ).toBe(200);
    const { token } = (
      await post(path, strangerToken, { action: 'invite', role: 'member', account })
    ).json();
    expect((await post(path, ownerToken, { action: 'accept', token })).statusCode).toBe(200);
    expect((await connect(next)).statusCode).toBe(201);
    expect((await enqueue(c)).statusCode).toBe(403);
    await runPlatformJobOnce(sql, runtime);
    expect(runtime.execute).not.toHaveBeenCalled();
    expect((await get('/jobs/' + job.id, org.api_key)).json().state).toBe('cancelled');
  });

  it('keeps verified comment evidence while refusing fresh work after owner revocation', async () => {
    await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,allow_issues,allow_comments) VALUES (${org.organization_id},123,11,'Samarth208P/Leash',1,true,true)`;
    const grant = await connected(5, ['github:comment']);
    const proposal = {
      action: 'github:comment',
      repo: 'Samarth208P/Leash',
      issue: 7,
      body: 'Reviewed fixture',
    } as const;
    const submit = () =>
      post(
        '/actions',
        org.api_key,
        {
          ...proposal,
          connection_id: grant.id,
          access_token: grant.token,
        },
        randomUUID(),
      );
    const root = 'https://api.github.com/repos/' + proposal.repo;
    let writes = 0;
    const comment = {
      id: 34,
      issue_url: root + '/issues/7',
      performed_via_github_app: { id: 123 },
      body: '',
    };
    const provider = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/access_tokens')) return Response.json({ token: 'fixture' });
      if (url === root)
        return Response.json({
          id: 1,
          archived: false,
          disabled: false,
          has_issues: true,
          full_name: proposal.repo,
          description: null,
        });
      if (url === comment.issue_url) return Response.json({ id: 2, number: 7, title: 'Fixture' });
      if (url === comment.issue_url + '/comments' && init.method === 'POST') {
        writes++;
        comment.body = JSON.parse(String(init.body)).body;
        return Response.json(comment);
      }
      if (url === root + '/issues/comments/34' && writes) return Response.json(comment);
      throw Error('Unexpected provider request');
    });
    vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'true')
      .stubEnv('ONLEASH_GITHUB_APP_ID', '123')
      .stubEnv('ONLEASH_GITHUB_PRIVATE_KEY', githubKey);
    vi.stubGlobal('fetch', provider);
    try {
      const response = await submit();
      expect(response.statusCode, response.body).toBe(202);
      const { id, digest } = response.json();
      const expected = { id, digest, connection_id: grant.id, proposal, appId: 123 };
      expect(
        (await post('/owner/actions/' + id + '/approve', ownerToken, { digest })).statusCode,
      ).toBe(200);
      await runAction(sql);
      const status = async () => (await get('/actions/' + id, org.api_key)).json();
      const evidence = await status();
      expect(matchesCommentReceipt(expected, evidence, comment)).toBe(true);
      expect(writes).toBe(1);
      expect(
        (await post('/owner/connections/' + grant.id + '/revoke', ownerToken)).statusCode,
      ).toBe(200);
      provider.mockClear();
      expect((await submit()).statusCode).toBe(403);
      await runAction(sql);
      expect(provider).not.toHaveBeenCalled();
      expect(matchesCommentReceipt(expected, await status(), comment)).toBe(true);
      expect(await sql`SELECT id FROM platform_actions WHERE connection_id=${grant.id}`).toEqual([
        { id },
      ]);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it.each(['queued', 'preflight', 'read', 'rebind', 'stop', 'pause', 'policy', 'revoked'])(
    'blocks stale GitHub work during %s',
    async (phase) => {
      const { remove } = await teamFixture();
      const action = phase === 'read' ? 'github:repo' : 'github:comment';
      await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,allow_issues,allow_comments) VALUES (${org.organization_id},123,11,'Samarth208P/Leash',1,true,true)`;
      const c = await connected(5, [action]);
      vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'true')
        .stubEnv('ONLEASH_GITHUB_APP_ID', '123')
        .stubEnv('ONLEASH_GITHUB_PRIVATE_KEY', githubKey);
      const calls: string[] = [];
      vi.stubGlobal('fetch', async (url: string) => {
        calls.push(url);
        if (url.endsWith('/access_tokens')) return Response.json({ token: 'fixture' });
        if (url.endsWith('/Leash')) {
          if (phase === 'read') await remove();
          return Response.json({
            id: 1,
            archived: false,
            disabled: false,
            has_issues: true,
            full_name: 'Samarth208P/Leash',
            description: 'fixture',
          });
        }
        if (url.endsWith('/issues/7')) {
          if (phase === 'stop') await dispatchCommand(sql, ['stop', org.organization_id]);
          else if (phase === 'rebind') {
            await sql`UPDATE platform_github_bindings SET revoked_at=now() WHERE organization_id=${org.organization_id}`;
            await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id,allow_issues,allow_comments) VALUES (${org.organization_id},123,11,'Samarth208P/Leash',1,true,true)`;
          } else if (phase === 'pause')
            await sql`UPDATE platform_agents SET paused_at=now() WHERE id=${c.agent_id}`;
          else if (phase === 'policy')
            await sql`UPDATE platform_connections SET policy_version=policy_version+1 WHERE id=${c.id}`;
          else if (phase === 'revoked')
            await sql`UPDATE platform_connections SET revoked_at=now() WHERE id=${c.id}`;
          else await remove();
          return Response.json({ id: 2, number: 7, title: 'fixture' });
        }
        throw Error('Unexpected provider request');
      });
      try {
        const proposal = await post(
          '/actions',
          org.api_key,
          {
            action,
            repo: 'Samarth208P/Leash',
            connection_id: c.id,
            access_token: c.token,
            ...(phase === 'read' ? {} : { issue: 7, body: 'Test' }),
          },
          randomUUID(),
        );
        expect(proposal.statusCode, proposal.body).toBe(202);
        const { id, digest } = proposal.json();
        if (phase === 'read') expect(proposal.json().state).toBe('approved');
        else
          expect(
            (await post('/owner/actions/' + id + '/approve', ownerToken, { digest })).statusCode,
          ).toBe(200);
        if (phase === 'queued') await remove();
        await runAction(sql);
        expect(calls).toHaveLength(phase === 'queued' ? 0 : phase === 'read' ? 2 : 3);
        expect(await sql`SELECT state FROM platform_actions WHERE id=${id}`).toEqual([
          { state: 'cancelled' },
        ]);
        expect(
          await sql`SELECT action_id FROM platform_action_receipts WHERE action_id=${id}`,
        ).toHaveLength(0);
      } finally {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      }
    },
  );
  it('discards late research when the agent owner loses membership', async () => {
    const { remove } = await teamFixture();
    const c = await connected(),
      job = (await enqueue(c)).json();
    vi.mocked(runtime.execute).mockImplementationOnce(async () => {
      await remove();
      return result();
    });
    await runPlatformJobOnce(sql, runtime);
    expect(runtime.execute).toHaveBeenCalledOnce();
    expect(await sql`SELECT state,result FROM platform_jobs WHERE id=${job.id}`).toEqual([
      { state: 'cancelled', result: null },
    ]);
  });
  it('pages team history only for current managers and rejects foreign cursors', async () => {
    const { path, account } = await teamFixture();
    const foreign = randomUUID();
    await sql`INSERT INTO platform_team_history(id,organization_id,actor,operation,target,allowed) VALUES (${foreign},${other.organization_id},${owner},'remove',${account},true)`;
    await sql`INSERT INTO platform_team_history(organization_id,actor,operation,target,allowed,created_at) SELECT ${org.organization_id},${owner},'change_admin',${account},false,now() FROM generate_series(1,11)`;
    expect((await get(path, ownerToken)).statusCode).toBe(404);
    expect((await get(path, org.api_key)).statusCode).toBe(401);
    const history = async (cursor = '') => (await get(path + cursor, strangerToken)).json().history;
    const first = await history();
    expect(first.items).toHaveLength(10);
    expect(first.items[0]).toMatchObject({
      actor: account,
      target: account,
      operation: 'change_admin',
      allowed: false,
      created_at: expect.any(String),
    });
    const last = await history('?cursor=' + first.next_cursor);
    expect(last.items).toHaveLength(1);
    expect(first.items).not.toContainEqual(last.items[0]);
    expect(last.next_cursor).toBeNull();
    expect((await history('?cursor=' + foreign)).items).toEqual([]);
    await sql`UPDATE platform_memberships SET role='member' WHERE organization_id=${org.organization_id} AND subject=${stranger}`;
    expect((await get(path + '?cursor=' + first.next_cursor, strangerToken)).statusCode).toBe(404);
  });
  it('cancels queued work on revocation and denies replay and result access', async () => {
    const c = await connected(),
      key = randomUUID(),
      job = (await enqueue(c, key)).json();
    await sql`UPDATE platform_connections SET revoked_at=now() WHERE id=${c.id}`;
    await runPlatformJobOnce(sql, runtime);
    expect(runtime.execute).not.toHaveBeenCalled();
    expect((await get('/jobs/' + job.id, org.api_key)).json().state).toBe('cancelled');
    expect((await enqueue(c, key)).statusCode).toBe(403);
    expect(
      (
        await post('/jobs/' + job.id + '/result', org.api_key, {
          connection_id: c.id,
          access_token: c.token,
        })
      ).statusCode,
    ).toBe(403);
  });
  it('discards an in-flight result if authorization is withdrawn', async () => {
    const c = await connected(),
      job = (await enqueue(c)).json();
    vi.mocked(runtime.execute).mockImplementationOnce(async () => {
      await sql`UPDATE platform_agents SET disabled_at=now() WHERE id=${c.agent_id}`;
      return result();
    });
    await runPlatformJobOnce(sql, runtime);
    const view = (await get('/jobs/' + job.id, org.api_key)).json();
    expect(view.state).toBe('cancelled');
    expect(view.result).toBeNull();
  });
  it('expires only aged charges for resolved operations in the selected workspace', async () => {
    const c = await connected(8);
    const sibling = await connected(5, ['research:run'], undefined, c.agent_id, other);
    const scope = org.organization_id;
    const apply = () => usageRetention(sql, scope, { mode: 'apply', hold: false, batch: 1 });
    const job = async (hours: number, finished = true, foreign = false) => {
      const target = foreign ? sibling : c;
      const workspace = foreign ? other : org;
      const result = await post(
        '/jobs',
        workspace.api_key,
        { connection_id: target.id, access_token: target.token },
        randomUUID(),
      );
      expect(result.statusCode).toBe(202);
      const id = result.json().id as string;
      if (finished) await sql`UPDATE platform_jobs SET state='failed' WHERE id=${id}`;
      await sql`INSERT INTO platform_execution_usage(organization_id,operation_id,kind,charged_at)
        VALUES (${workspace.organization_id},${id},'research',now()-${hours}*interval '1 hour')`;
      return id;
    };
    const first = await job(400),
      second = await job(336);
    const active = await job(410, false),
      fresh = await job(335),
      foreign = await job(420, true, true);
    await expect(usageRetention(sql, scope, { mode: 'apply' })).rejects.toThrow('hold');
    await expect(usageRetention(sql, scope, { batch: 501 })).rejects.toThrow('batch');
    await expect(
      sql`DELETE FROM platform_execution_usage WHERE operation_id=${first}`,
    ).rejects.toThrow();
    expect(await usageRetention(sql, scope)).toEqual({ applied: false, charges: 2 });
    await sql.begin(async (tx) => {
      await tx`SELECT 1 FROM platform_execution_usage WHERE operation_id=${first} FOR UPDATE`;
      expect(await apply()).toEqual({ applied: true, charges: 1 });
      expect(
        await tx`SELECT 1 FROM platform_execution_usage WHERE operation_id=${second}`,
      ).toHaveLength(0);
    });
    expect(await apply()).toEqual({ applied: true, charges: 1 });
    expect(await apply()).toEqual({ applied: true, charges: 0 });
    expect(
      (await sql`SELECT operation_id FROM platform_execution_usage`)
        .map((r) => r.operation_id)
        .sort(),
    ).toEqual([active, fresh, foreign].sort());
    expect(await sql`SELECT id FROM platform_jobs`).toHaveLength(5);
  });
  it('keeps unknown, disputed and unlinked usage while removing resolved comment charges', async () => {
    const c = await connected(5, ['github:comment']);
    const scope = org.organization_id;
    const retained: string[] = [];
    for (const state of ['verified', 'unknown', 'manual_review', 'running', 'missing']) {
      const id = randomUUID();
      if (state !== 'verified') retained.push(id);
      if (state !== 'missing') {
        await sql`INSERT INTO platform_actions(id,agent_id,organization_id,connection_id,token_hash,installation,idempotency_key,action,repo,issue,body,digest,state,expires_at,policy_version)
          VALUES(${id},${c.agent_id},${scope},${c.id},'fixture','123:11',${id},'github:comment','acme/docs',42,'test','digest',${state},now(),1)`;
      }
      await sql`INSERT INTO platform_execution_usage(organization_id,operation_id,kind,charged_at)
        VALUES(${scope},${id},'comment',now()-interval '400 hours')`;
    }
    await expect(
      sql.begin(async (tx) => {
        await tx`SELECT set_config('onleash.usage_retention',${scope},true)`;
        await tx`DELETE FROM platform_execution_usage WHERE organization_id=${scope}`;
      }),
    ).rejects.toMatchObject({ code: '23514' });
    expect(await usageRetention(sql, scope, { mode: 'apply', hold: false })).toEqual({
      applied: true,
      charges: 1,
    });
    expect(
      (await sql`SELECT operation_id FROM platform_execution_usage`)
        .map((r) => r.operation_id)
        .sort(),
    ).toEqual(retained.sort());
    expect(await sql`SELECT id FROM platform_action_transitions`).toHaveLength(4);
  });
  it('retires a completed research grant end to end and keeps its sibling usable', async () => {
    const c = await connected();
    const sibling = await connected(5, ['research:run'], undefined, c.agent_id, other);
    const job = (await enqueue(c)).json();
    const workspace = org.organization_id;
    // Seed the original reservation before the worker resumes this job.
    await sql`INSERT INTO platform_execution_usage VALUES(${workspace},${job.id},'research',now()-interval '31 days')`;
    await runPlatformJobOnce(sql, runtime);
    const [account] = await sql`SELECT id FROM platform_accounts WHERE subject=${owner}`;
    const apply = (collection: string, agent = false) =>
      retentionCommand(sql, [
        collection,
        workspace,
        ...(agent ? [account!.id, c.agent_id] : []),
        '--apply',
        '--workspace-cleared',
        ...(agent ? ['--agent-cleared'] : []),
      ]);
    const [grant] = await sql`UPDATE platform_connections SET revoked_at=now()-interval '31 days'
      WHERE id=${c.id} RETURNING event_id`;
    await sql`UPDATE platform_events SET closed_at=now()-interval '31 days' WHERE id=${grant!.event_id}`;
    await sql`UPDATE platform_agent_audit SET occurred_at=now()-interval '31 days' WHERE connection_id=${c.id}`;
    await sql`UPDATE platform_decisions SET created_at=now()-interval '32 days' WHERE connection_id=${c.id}`;
    await sql`UPDATE platform_jobs SET created_at=now()-interval '32 days',finished_at=now()-interval '31 days' WHERE id=${job.id}`;
    await sql`UPDATE platform_tokens SET expires_at=now()-interval '2 hours' WHERE connection_id=${c.id}`;
    await pruneExpired(sql);
    expect(await apply('events')).toMatchObject({ events: 0 });
    expect(await apply('grants', true)).toMatchObject({ grants: 0 });
    expect(await apply('decisions', true)).toMatchObject({ decisions: 0 });
    expect(await apply('jobs', true)).toMatchObject({ jobs: 0 });
    expect(await apply('usage')).toMatchObject({ charges: 1 });
    expect(await apply('research')).toMatchObject({ results: 1 });
    expect(await apply('jobs', true)).toMatchObject({ jobs: 1 });
    expect(await apply('decisions', true)).toMatchObject({ decisions: 1 });
    expect(await apply('connections', true)).toMatchObject({ events: 2 });
    expect(await apply('grants', true)).toMatchObject({ grants: 1 });
    expect(await apply('events')).toMatchObject({ events: 1 });
    expect(await apply('grants', true)).toMatchObject({ grants: 0 });
    expect(await apply('events')).toMatchObject({ events: 0 });
    expect((await enqueue(c)).statusCode).toBe(404);
    const fresh = await post(
      '/jobs',
      other.api_key,
      { connection_id: sibling.id, access_token: sibling.token },
      randomUUID(),
    );
    expect(fresh.statusCode).toBe(202);
    await runPlatformJobOnce(sql, runtime);
    expect(await sql`SELECT state FROM platform_jobs WHERE id=${fresh.json().id}`).toMatchObject([
      { state: 'succeeded' },
    ]);
  });

  it('keeps job replay protection until grant, charge and research cleanup finish', async () => {
    const c = await connected(8);
    const scope = org.organization_id;
    const key = randomUUID();
    const seed = async (k = randomUUID()) => {
      const response = await enqueue(c, k);
      expect(response.statusCode).toBe(202);
      const id = response.json().id as string;
      await sql`UPDATE platform_jobs SET state='failed' WHERE id=${id}`;
      await sql`UPDATE platform_jobs SET created_at=now()-interval '32 days',finished_at=now()-interval '31 days' WHERE id=${id}`;
      return id;
    };
    const id = await seed(key),
      fresh = await seed(),
      charged = await seed(),
      content = await seed(),
      evidence = await seed();
    await sql`INSERT INTO platform_research_evidence(job_id,verified,category) VALUES(${evidence},false,'research')`;
    const pending = (await enqueue(c)).json().id;
    await sql`UPDATE platform_jobs SET finished_at=now() WHERE id=${fresh}`;
    await sql`UPDATE platform_jobs SET result='{"detail":"private"}' WHERE id=${content}`;
    await sql`INSERT INTO platform_execution_usage VALUES(${scope},${charged},'research',now()-interval '31 days')`;
    const apply = () =>
      jobRetention(sql, owner, c.agent_id, scope, {
        mode: 'apply',
        hold: false,
        workspaceHold: false,
      });
    expect((await apply()).jobs).toBe(0);
    expect((await enqueue(c, key)).json().id).toBe(id);
    await sql`UPDATE platform_connections SET revoked_at=now()-interval '31 days' WHERE id=${c.id}`;
    expect((await apply()).jobs).toBe(0);
    await sql`UPDATE platform_tokens SET expires_at=now()-interval '1 second' WHERE connection_id=${c.id}`;
    await sql`UPDATE platform_codes SET expires_at=now()-interval '1 second' WHERE connection_id=${c.id}`;
    await expect(
      jobRetention(sql, owner, c.agent_id, scope, { mode: 'apply', hold: false }),
    ).rejects.toThrow('hold');
    expect((await jobRetention(sql, owner, c.agent_id, other.organization_id)).jobs).toBe(0);
    expect(await jobRetention(sql, owner, c.agent_id, scope)).toEqual({ applied: false, jobs: 1 });
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM platform_jobs WHERE id=${id} FOR UPDATE`;
      expect((await apply()).jobs).toBe(0);
    });
    expect((await apply()).jobs).toBe(1);
    expect((await apply()).jobs).toBe(0);
    await usageRetention(sql, scope, { mode: 'apply', hold: false });
    expect((await apply()).jobs).toBe(1);
    expect(
      await sql`SELECT job_id FROM platform_research_evidence WHERE job_id=${evidence}`,
    ).toHaveLength(1);
    await researchRetention(sql, scope, { mode: 'apply', hold: false });
    expect((await apply()).jobs).toBe(2);
    expect(
      await sql`SELECT id FROM platform_jobs WHERE id IN ${sql([fresh, pending])}`,
    ).toHaveLength(2);
    expect(await sql`SELECT id FROM platform_decisions WHERE connection_id=${c.id}`).toHaveLength(
      6,
    );
    expect((await enqueue(c, key)).statusCode).toBe(403);
  });

  it('keeps a revoked grant until its event closes and every dependent record clears', async () => {
    const c = await connected();
    const sibling = await connected(5, undefined, undefined, c.agent_id, other);
    const [account] = await sql`SELECT id FROM platform_accounts WHERE subject=${owner}`;
    const [grant] = await sql`SELECT event_id FROM platform_connections WHERE id=${c.id}`;
    const event = grant!.event_id;
    const scope = [org.organization_id, account!.id, c.agent_id];
    const review = ['--apply', '--workspace-cleared', '--agent-cleared'];
    const grants = () => retentionCommand(sql, ['grants', ...scope, ...review]);
    const events = () =>
      retentionCommand(sql, ['events', org.organization_id, '--apply', '--workspace-cleared']);
    await sql`UPDATE platform_connections SET created_at=now()-interval '33 days',revoked_at=now()-interval '31 days' WHERE id IN (${c.id},${sibling.id})`;
    await sql`UPDATE platform_agent_audit SET occurred_at=now()-interval '31 days' WHERE connection_id IN (${c.id},${sibling.id})`;
    await sql`DELETE FROM platform_tokens WHERE connection_id IN (${c.id},${sibling.id})`;
    await sql`UPDATE platform_events SET closed_at=now()-interval '15 days' WHERE id=${event}`;
    expect(await events()).toMatchObject({ events: 0 });
    expect(await grants()).toMatchObject({ grants: 0 });
    const overview = ['overview', 'connections', ...scope];
    await expect(retentionCommand(sql, [...overview, ...review])).rejects.toThrow('Usage');
    expect(await retentionCommand(sql, overview)).toMatchObject({
      applied: false,
      connections: {
        connections: { applied: false, events: 2 },
        grants: { applied: false, grants: 0 },
        actions: { applied: false },
        jobs: { applied: false },
        receipts: { applied: false },
        decisions: { applied: false },
      },
    });
    expect(await retentionCommand(sql, ['connections', ...scope, ...review])).toMatchObject({
      events: 2,
    });
    await sql`UPDATE platform_events SET closed_at=NULL WHERE id=${event}`;
    expect(await grants()).toMatchObject({ grants: 0 });
    await sql`UPDATE platform_events SET closed_at=now()-interval '15 days' WHERE id=${event}`;
    await sql`INSERT INTO platform_tokens VALUES('expired',${c.id},now()-interval '1 hour')`;
    expect(await grants()).toMatchObject({ grants: 0 });
    await sql`DELETE FROM platform_tokens WHERE connection_id=${c.id}`;
    expect(await retentionCommand(sql, ['grants', ...scope])).toEqual({
      applied: false,
      grants: 1,
    });
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM platform_events WHERE id=${event} FOR UPDATE`;
      expect(await grants()).toMatchObject({ grants: 0 });
    });
    expect(await grants()).toMatchObject({ grants: 1 });
    expect(await grants()).toMatchObject({ grants: 0 });
    await sql`INSERT INTO platform_connect_sessions(id,event_id,role,redirect_uri,state,code_challenge,expires_at) VALUES(gen_random_uuid(),${event},'role','https://example.org','state','code',now())`;
    expect(await events()).toMatchObject({ events: 0 });
    await sql`DELETE FROM platform_connect_sessions WHERE event_id=${event}`;
    await sql`UPDATE platform_events SET closed_at=now()-interval '335 hours' WHERE id=${event}`;
    expect(await events()).toMatchObject({ events: 0 });
    await sql`UPDATE platform_events SET closed_at=now()-interval '336 hours' WHERE id=${event}`;
    expect(await events()).toMatchObject({ events: 1 });
    expect(await events()).toMatchObject({ events: 0 });
    expect(await sql`SELECT id FROM platform_connections WHERE id=${sibling.id}`).toHaveLength(1);
  });

  it('requires exact scope and hold flags before maintenance writes', async () => {
    const c = await connected();
    const [account] = await sql`SELECT id FROM platform_accounts WHERE subject=${owner}`;
    const scope = [org.organization_id, account!.id, c.agent_id];
    const run = (...args: string[]) => retentionCommand(sql, args);
    for (const collection of ['decisions', 'connections', 'actions', 'jobs', 'receipts'])
      expect(await run(collection, ...scope)).toMatchObject({ applied: false });
    for (const collection of [
      'usage',
      'team',
      'deliveries',
      'research',
      'qualification',
      'dispatch',
    ])
      expect(await run(collection, org.organization_id)).toMatchObject({ applied: false });
    expect(await run('dispatch', 'global')).toEqual({ applied: false, pairs: 0 });
    expect(await run('agent', account!.id, c.agent_id)).toMatchObject({ applied: false });
    expect(await run('recovery', account!.id)).toMatchObject({ applied: false });
    for (const args of [
      ['usage', 'global'],
      ['__proto__', org.organization_id],
      ['usage', org.organization_id, '--apply'],
      ['jobs', ...scope, '--apply', '--workspace-cleared'],
      ['jobs', ...scope, '--apply', '--agent-cleared'],
      ['jobs', ...scope, '--apply', '--workspace-cleared', '--agent-cleared', 'extra'],
      ['dispatch', 'global', '--apply', '--workspace-cleared'],
      ['recovery', account!.id, '--apply', '--agent-cleared'],
    ])
      await expect(run(...args)).rejects.toThrow('Usage');
    await expect(run('jobs', org.organization_id, randomUUID(), c.agent_id)).rejects.toThrow(
      'scope',
    );
    expect(
      await run('jobs', ...scope, '--apply', '--workspace-cleared', '--agent-cleared'),
    ).toEqual({ applied: true, jobs: 0 });
  });

  it('expires research content and bounded evidence separately without changing live metrics', async () => {
    const c = await connected();
    const sibling = await connected(5, ['research:run'], undefined, c.agent_id, other);
    const scope = org.organization_id;
    const apply = () => researchRetention(sql, scope, { mode: 'apply', hold: false, batch: 1 });
    const job = async (hours: number, otherTenant = false) => {
      const target = otherTenant ? sibling : c;
      const response = await post(
        '/jobs',
        otherTenant ? other.api_key : org.api_key,
        { connection_id: target.id, access_token: target.token },
        randomUUID(),
      );
      expect(response.statusCode).toBe(202);
      const id = response.json().id;
      await runPlatformJobOnce(sql, runtime);
      await sql`UPDATE platform_jobs SET finished_at=now()-${hours}*interval '1 hour',
        result='{"method":"repo_summary_readback","result":"passed","detail":{"secret":"content-canary","evaluation":{"task":"repo-summary-v1","evaluator":"readback-v1","runtime":"1.2"}}}'::jsonb WHERE id=${id}`;
      return id;
    };
    const old = await job(336);
    const fresh = await job(335);
    const foreign = await job(337, true);
    const path =
      '/agents/' +
      c.agent_id +
      '/metrics?from=' +
      new Date(Date.now() - 16 * 86400000).toISOString() +
      '&to=' +
      new Date().toISOString();
    const before = (await get(path, ownerToken)).json();
    expect(before.verified_research).toBe(3);
    expect(before.success_evidence).toEqual({
      policy_matched: 3,
      policy_unknown: 0,
      proof_present: 3,
      proof_unknown: 0,
    });
    expect(await researchRetention(sql, scope)).toEqual({
      applied: false,
      results: 1,
      evidence: 0,
    });
    await expect(researchRetention(sql, scope, { mode: 'apply' })).rejects.toThrow('hold');
    await expect(researchRetention(sql, scope, { batch: 501 })).rejects.toThrow('batch');
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM platform_jobs WHERE id=${old} FOR UPDATE`;
      expect((await apply()).results).toBe(0);
    });
    const runs = await Promise.all([apply(), apply()]);
    expect(runs[0]!.results + runs[1]!.results).toBe(1);
    expect(await sql`SELECT id FROM platform_jobs WHERE result IS NULL`).toEqual([{ id: old }]);
    expect(
      await sql`SELECT id FROM platform_jobs WHERE id IN (${fresh},${foreign}) AND result IS NOT NULL`,
    ).toHaveLength(2);
    expect(await sql`SELECT * FROM platform_research_evidence`).toEqual([
      { job_id: old, verified: true, category: 'research', runtime: '1.2' },
    ]);
    expect((await get(path, ownerToken)).json()).toMatchObject({
      verified_research: before.verified_research,
      success_evidence: before.success_evidence,
      evaluations: before.evaluations,
    });
    await sql`UPDATE platform_jobs SET finished_at=now()-interval '720 hours' WHERE id IN (${old},${fresh})`;
    expect(await apply()).toEqual({ applied: true, results: 1, evidence: 1 });
    expect(await sql`SELECT * FROM platform_research_evidence`).toHaveLength(0);
    expect(await apply()).toEqual({ applied: true, results: 0, evidence: 0 });
    expect(
      await sql`SELECT d.id FROM platform_decisions d JOIN platform_jobs j ON j.decision_id=d.id`,
    ).toHaveLength(3);
  });
  it('holds one workspace until a reviewed resume and preserves owner safety controls', async () => {
    const c = await connected();
    const sibling = await connected(5, ['research:run'], undefined, c.agent_id, other);
    const key = randomUUID();
    const job = (await enqueue(c, key)).json();
    const scope = org.organization_id;
    const stop = ['suspend', scope, 'capacity', 'CASE-123'];
    await expect(workspaceControl(sql, ['status', randomUUID()])).rejects.toThrow(
      'Unknown workspace',
    );
    await expect(workspaceControl(sql, [...stop.slice(0, 3), 'personal details'])).rejects.toThrow(
      'Expected workspace',
    );
    const held = await workspaceControl(sql, stop);
    const [actor] = await sql`SELECT session_user AS name`;
    expect(held).toMatchObject({
      suspended: true,
      disabled: false,
      event: {
        reason: 'capacity',
        actor: actor!.name,
        case_ref: 'CASE-123',
        created_at: expect.any(Date),
      },
    });
    expect(await workspaceControl(sql, stop)).toEqual(held);
    const context = await get('/organization/context', org.api_key);
    expect(context.json().usage).toMatchObject({ suspended: true });
    expect(context.body).not.toContain('CASE-123');
    await expect(sql`DELETE FROM platform_workspace_controls`).rejects.toThrow();
    const denied = await enqueue(c);
    expect(denied.statusCode, denied.body).toBe(403);
    expect(denied.json().error.code).toBe('workspace_suspended');
    expect((await enqueue(c, key)).json().id).toBe(job.id);
    expect((await post('/owner/connections/' + c.id + '/token', ownerToken)).statusCode).toBe(403);
    expect(await runPlatformJobOnce(sql, runtime)).toBe(false);
    expect(
      (
        await post(
          '/jobs',
          other.api_key,
          { connection_id: sibling.id, access_token: sibling.token },
          randomUUID(),
        )
      ).statusCode,
    ).toBe(202);
    expect(await runPlatformJobOnce(sql, runtime)).toBe(true);
    expect(
      await sql`SELECT state,used_calls FROM platform_jobs j JOIN platform_connections c ON c.id=j.connection_id WHERE j.id=${job.id}`,
    ).toEqual([{ state: 'queued', used_calls: 1 }]);
    vi.stubEnv('ONLEASH_CAPACITY_PERCENT', '90');
    try {
      const path =
        '/agents/' +
        c.agent_id +
        '/export?from=' +
        new Date(Date.now() - 60000).toISOString() +
        '&to=' +
        new Date().toISOString();
      expect((await get(path, strangerToken)).statusCode).toBe(404);
      expect((await get(path, ownerToken)).json().items.length).toBeGreaterThan(0);
      expect((await get('/owner/connections', ownerToken)).statusCode).toBe(200);
      expect((await post('/owner/connections/' + c.id + '/revoke', ownerToken)).statusCode).toBe(
        200,
      );
    } finally {
      vi.unstubAllEnvs();
    }
    const resume = ['resume', scope, held.event!.id, 'CASE-124'];
    await expect(workspaceControl(sql, resume)).rejects.toThrow('Expected workspace');
    await expect(
      workspaceControl(sql, ['resume', scope, randomUUID(), 'CASE-124', '--reviewed']),
    ).rejects.toThrow('Suspension changed');
    const attempts = await Promise.allSettled(
      [1, 2].map(() => workspaceControl(sql, [...resume, '--reviewed'])),
    );
    expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
    expect(await workspaceControl(sql, ['status', scope])).toMatchObject({
      suspended: false,
      event: { reviewed_id: held.event!.id },
    });
    expect((await enqueue(c)).statusCode).toBe(403);
  });
  it('throttles new work in stages and preserves existing access and idempotent retrieval', async () => {
    const c = await connected(5);
    const key = randomUUID();
    const admitted = await enqueue(c, key);
    expect(admitted.statusCode).toBe(202);
    const capabilities = async () => (await get('/capabilities', ownerToken)).json();
    const setting = 'ONLEASH_CAPACITY_PERCENT';
    try {
      vi.stubEnv(setting, '49');
      vi.stubEnv('ONLEASH_REGISTRATION_OPEN', 'false');
      expect(await capabilities()).toMatchObject({
        capacity: 'normal',
        github_login: false,
        research_jobs: true,
        organization_signup: false,
        managed_agents: false,
      });
      expect((await post('/organizations', ownerToken, { name: 'Closed' })).statusCode).toBe(503);
      expect(
        (await post('/agents/managed', ownerToken, { name: 'Closed' }, randomUUID())).statusCode,
      ).toBe(503);
      expect((await get('/owner/connections', ownerToken)).statusCode).toBe(200);
      vi.stubEnv('ONLEASH_REGISTRATION_OPEN', 'true');
      expect(await capabilities()).toMatchObject({
        research_jobs: true,
        organization_signup: true,
      });
      vi.stubEnv(setting, '50');
      expect(await capabilities()).toMatchObject({ capacity: 'review', research_jobs: true });
      vi.stubEnv(setting, '75');
      expect(await capabilities()).toMatchObject({
        capacity: 'reduced',
        research_jobs: false,
        organization_signup: true,
      });
      expect((await enqueue(c)).statusCode).toBe(503);
      vi.stubEnv(setting, '90');
      expect(await capabilities()).toMatchObject({
        capacity: 'limited',
        organization_signup: false,
        managed_agents: false,
      });
      expect((await post('/organizations', ownerToken, { name: 'Over capacity' })).statusCode).toBe(
        503,
      );
      expect(
        (await post('/agents/managed', ownerToken, { name: 'New agent' }, randomUUID())).statusCode,
      ).toBe(503);
      expect((await enqueue(c, key)).json().id).toBe(admitted.json().id);
      expect((await get('/owner/connections', ownerToken)).statusCode).toBe(200);
      expect((await post('/owner/connections/' + c.id + '/revoke', ownerToken)).statusCode).toBe(
        200,
      );
      expect(await sql`SELECT id FROM platform_jobs`).toHaveLength(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('cancels over-budget research before contacting the runtime', async () => {
    const c = await connected();
    const job = (await enqueue(c)).json();
    await sql`INSERT INTO platform_execution_usage(organization_id,operation_id,kind,charged_at)
      SELECT ${org.organization_id},gen_random_uuid(),'read',now() FROM generate_series(1,50)`;
    await runPlatformJobOnce(sql, runtime);
    expect(runtime.execute).not.toHaveBeenCalled();
    expect(await sql`SELECT state,error FROM platform_jobs WHERE id=${job.id}`).toMatchObject([
      { state: 'cancelled', error: 'daily_limit' },
    ]);
    expect((await get('/organization/context', org.api_key)).json().usage).toMatchObject({
      executions: 50,
      comments: 0,
      remaining_executions: 0,
      remaining_comments: 0,
    });
  });
  it('bounds retry count and keeps provider secrets out of errors', async () => {
    const c = await connected(),
      job = (await enqueue(c)).json();
    vi.mocked(runtime.execute).mockRejectedValue(new Error('secret-provider-value'));
    for (let i = 0; i < 3; i++) {
      await runPlatformJobOnce(sql, runtime);
      await sql`UPDATE platform_jobs SET available_at=now() WHERE id=${job.id}`;
    }
    const view = (await get('/jobs/' + job.id, org.api_key)).json();
    expect(view.state).toBe('failed');
    expect(await sql`SELECT operation_id FROM platform_execution_usage`).toEqual([
      { operation_id: job.id },
    ]);
    expect(JSON.stringify(view)).not.toContain('secret-provider-value');
    expect(
      (await sql`SELECT used_calls FROM platform_connections WHERE id=${c.id}`)[0]!.used_calls,
    ).toBe(1);
  });
  it('recovers expired leases and fences a worker after cancellation', async () => {
    const c = await connected(),
      job = (await enqueue(c)).json();
    await sql`UPDATE platform_jobs SET state='running',attempts=1,lease_token=${randomUUID()},lease_until=now()-interval '1 second' WHERE id=${job.id}`;
    vi.mocked(runtime.execute).mockImplementationOnce(async () => {
      expect((await post('/owner/jobs/' + job.id + '/cancel', ownerToken)).statusCode).toBe(200);
      return result();
    });
    await runPlatformJobOnce(sql, runtime);
    expect((await get('/jobs/' + job.id, org.api_key)).json().state).toBe('cancelled');
  });
  it('stops queued work after token expiry and hides secrets in job views', async () => {
    const c = await connected(),
      job = (await enqueue(c)).json();
    expect(job.token_hash).toBeUndefined();
    expect(job.idempotency_key).toBeUndefined();
    await sql`UPDATE platform_tokens SET expires_at=now()-interval '1 second' WHERE token_hash=${sha256(c.token)}`;
    await runPlatformJobOnce(sql, runtime);
    expect(runtime.execute).not.toHaveBeenCalled();
    expect((await get('/jobs/' + job.id, org.api_key)).json().state).toBe('cancelled');
  });
  it('allows only one concurrent worker to execute a job with an active lease', async () => {
    const c = await connected(),
      job = (await enqueue(c)).json();
    const entered = deferred<void>(),
      release = deferred<CheckOutcome>();
    vi.mocked(runtime.execute).mockImplementationOnce(async () => {
      entered.resolve();
      return release.promise;
    });
    const workers = [runPlatformJobOnce(sql, runtime), runPlatformJobOnce(sql, runtime)];
    try {
      await entered.promise;
      expect(await Promise.race(workers)).toBe(false);
      expect(runtime.execute).toHaveBeenCalledTimes(1);
      expect((await get('/jobs/' + job.id, org.api_key)).json().state).toBe('running');
    } finally {
      release.resolve(result());
      await Promise.all(workers);
    }
    const [stored] = await sql`SELECT state,attempts FROM platform_jobs WHERE id=${job.id}`;
    expect(stored).toMatchObject({ state: 'succeeded', attempts: 1 });
    expect(
      (await sql`SELECT used_calls FROM platform_connections WHERE id=${c.id}`)[0]!.used_calls,
    ).toBe(1);
  });
  it('does not publish after its lease expires even before another worker claims the job', async () => {
    const c = await connected(),
      job = (await enqueue(c)).json();
    vi.mocked(runtime.execute).mockImplementationOnce(async () => {
      await sql`UPDATE platform_jobs SET lease_until=now()-interval '1 second' WHERE id=${job.id}`;
      return result();
    });
    await runPlatformJobOnce(sql, runtime);
    const [expired] = await sql`SELECT state,attempts,result FROM platform_jobs WHERE id=${job.id}`;
    expect(expired).toMatchObject({ state: 'running', attempts: 1, result: null });
    await runPlatformJobOnce(sql, runtime);
    const [recovered] = await sql`SELECT state,attempts FROM platform_jobs WHERE id=${job.id}`;
    expect(recovered).toMatchObject({ state: 'succeeded', attempts: 2 });
    expect(
      (await sql`SELECT used_calls FROM platform_connections WHERE id=${c.id}`)[0]!.used_calls,
    ).toBe(1);
  });
  it('fences a late completion while a replacement worker owns the running job', async () => {
    const c = await connected(),
      job = (await enqueue(c)).json();
    const firstEntered = deferred<void>(),
      firstResult = deferred<CheckOutcome>();
    const secondEntered = deferred<void>(),
      secondResult = deferred<CheckOutcome>();
    vi.mocked(runtime.execute)
      .mockImplementationOnce(async () => {
        firstEntered.resolve();
        return firstResult.promise;
      })
      .mockImplementationOnce(async () => {
        secondEntered.resolve();
        return secondResult.promise;
      });
    const first = runPlatformJobOnce(sql, runtime);
    let second: Promise<boolean> | undefined;
    const stale = { ...result(), evidence: [{ kind: 'task_digest', ref: '0x' + '4'.repeat(64) }] };
    const winner = { ...result(), evidence: [{ kind: 'task_digest', ref: '0x' + '5'.repeat(64) }] };
    try {
      await firstEntered.promise;
      const [original] = await sql`SELECT lease_token FROM platform_jobs WHERE id=${job.id}`;
      await sql`UPDATE platform_jobs SET lease_until=now()-interval '1 second' WHERE id=${job.id}`;
      second = runPlatformJobOnce(sql, runtime);
      await secondEntered.promise;
      const [replacement] = await sql`SELECT lease_token FROM platform_jobs WHERE id=${job.id}`;
      expect(replacement!.lease_token).not.toBe(original!.lease_token);
      firstResult.resolve(stale);
      await first;
      const [during] =
        await sql`SELECT state,result,lease_token,attempts FROM platform_jobs WHERE id=${job.id}`;
      expect(during).toMatchObject({
        state: 'running',
        result: null,
        lease_token: replacement!.lease_token,
        attempts: 2,
      });
      secondResult.resolve(winner);
      await second;
      const [done] = await sql`SELECT state,result,attempts FROM platform_jobs WHERE id=${job.id}`;
      expect(done).toMatchObject({ state: 'succeeded', result: winner, attempts: 2 });
      expect(runtime.execute).toHaveBeenCalledTimes(2);
      expect(
        (await sql`SELECT used_calls FROM platform_connections WHERE id=${c.id}`)[0]!.used_calls,
      ).toBe(1);
    } finally {
      firstResult.resolve(stale);
      secondResult.resolve(winner);
      await Promise.all([first, second]);
    }
  });
  it.each([
    [
      'expired',
      () => ({
        ...result(),
        observed_at: new Date(Date.now() - 10000).toISOString(),
        expires_at: new Date(Date.now() - 1000).toISOString(),
      }),
    ],
    ['future', () => ({ ...result(), observed_at: new Date(Date.now() + 60000).toISOString() })],
    ['stale', () => ({ ...result(), observed_at: new Date(Date.now() - 301000).toISOString() })],
    [
      'malformed digest',
      () => ({ ...result(), evidence: [{ kind: 'task_digest', ref: 'invalid-digest' }] }),
    ],
    [
      'zero digest',
      () => ({ ...result(), evidence: [{ kind: 'task_digest', ref: '0x' + '0'.repeat(64) }] }),
    ],
    [
      'duplicate digest',
      () => ({ ...result(), evidence: [...result().evidence!, ...result().evidence!] }),
    ],
    [
      'missing digest',
      () => ({ ...result(), evidence: [{ kind: 'readme_sha256', ref: '3'.repeat(64) }] }),
    ],
    [
      'missing expiry',
      () => {
        const candidate = result();
        delete candidate.expires_at;
        return candidate;
      },
    ],
  ] as const)(
    'rejects %s success observations without publishing or charging another call',
    async (_name, candidate) => {
      const c = await connected(),
        job = (await enqueue(c)).json();
      vi.mocked(runtime.execute).mockImplementation(async () => candidate());
      for (let attempt = 1; attempt <= 3; attempt++) {
        await runPlatformJobOnce(sql, runtime);
        const [stored] =
          await sql`SELECT state,attempts,result FROM platform_jobs WHERE id=${job.id}`;
        expect(stored).toMatchObject({
          state: attempt < 3 ? 'queued' : 'failed',
          attempts: attempt,
          result: null,
        });
        if (attempt < 3) await sql`UPDATE platform_jobs SET available_at=now() WHERE id=${job.id}`;
      }
      expect(runtime.execute).toHaveBeenCalledTimes(3);
      expect(
        (await sql`SELECT used_calls FROM platform_connections WHERE id=${c.id}`)[0]!.used_calls,
      ).toBe(1);
    },
  );
});
