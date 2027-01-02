import { createHmac, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { it, expect, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectDatabase, createOrganization, migrate, sha256 } from '../src/database.js';
import { runAction } from '../src/services/actions/index.js';

const database = process.env.TEST_DATABASE_URL;
// The plan is read once at module initialization.
vi.hoisted(() => vi.stubEnv('ONLEASH_MULTI_INSTALLATIONS', 'true'));
const secret = () => randomBytes(32).toString('base64url');
const tenants = [
  { id: 11, login: 'north', repository: 101 },
  { id: 22, login: 'south', repository: 201 },
  { id: 33, login: 'east', repository: 301 },
];

// Only the provider is simulated. Exercise OAuth, consent, policy, dispatch and receipt storage.
it.skipIf(!database)(
  'isolates two verified GitHub installations from setup through revocation',
  async () => {
    const schema = 'test_' + randomUUID().replaceAll('-', '');
    const root = connectDatabase(database!);
    await root`CREATE SCHEMA ${root(schema)}`;
    const sql = connectDatabase(database!, schema);
    const app = buildApp({
      sql,
      signingKey: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString(),
      setupSecret: secret(),
      publicUrl: 'https://example.test',
    });
    const issued: string[] = [];
    const owner = secret(),
      agent = randomUUID();
    const post = (path: string, token: string, payload: object) =>
      app.inject({
        method: 'POST',
        url: '/v1/platform' + path,
        headers: { authorization: 'Bearer ' + token, 'idempotency-key': randomUUID() },
        payload,
      });
    async function workspace(name: string) {
      const org = await createOrganization(sql, name);
      await sql`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${org.organization_id},'owner','owner')`;
      return { ...org, name };
    }
    async function setup(
      org: Awaited<ReturnType<typeof workspace>>,
      { id, login, repository }: (typeof tenants)[number],
    ) {
      const step = async (route: string, payload: object = {}) => {
        const res = await post(
          '/organizations/' + org.organization_id + '/github/' + route,
          owner,
          payload,
        );
        expect(res.statusCode, res.body).toBe(200);
        return res.json();
      };
      const start = await step('setup');
      const auth = await step('callback', {
        state: new URL(start.url).searchParams.get('state'),
        installation_id: id,
      });
      const { review } = await step('verify', {
        state: new URL(auth.url).searchParams.get('state'),
        code: login,
      });
      expect(await step('review', { review })).toMatchObject({
        workspaceName: org.name,
        accountLogin: login,
        repositories: [{ id: repository, canComment: true }, { id: repository + 1 }],
      });
      expect(
        await step('activate', {
          review,
          repository_id: repository,
          issues: id === 11,
          comments: false,
        }),
      ).toEqual({ status: 'connected', repository: login + '/docs' });
      async function connect(repo: string) {
        const event = randomUUID(),
          connection_id = randomUUID(),
          access_token = secret();
        await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES (${event},${org.organization_id},'{}',now()+interval '1 hour')`;
        await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at)
      VALUES (${connection_id},${agent},${event},'docs','["github:repo","github:issue","github:comment"]',${'github:' + repo},10,now()+interval '1 hour')`;
        await sql`INSERT INTO platform_tokens(token_hash,connection_id,expires_at) VALUES (${sha256(access_token)},${connection_id},now()+interval '1 hour')`;
        return (action = 'github:repo') =>
          post('/actions', org.api_key, {
            connection_id,
            access_token,
            action,
            repo,
            ...(action === 'github:repo' ? {} : { issue: 5 }),
            ...(action === 'github:comment' ? { body: 'Not authorized' } : {}),
          });
      }
      return {
        read: await connect(login + '/docs'),
        unselected: await connect(login + '/private'),
      };
    }
    try {
      await migrate(sql);
      await sql`INSERT INTO platform_accounts(subject) VALUES ('owner')`;
      await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES (${sha256(owner)},'owner',now()+interval '1 hour')`;
      await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key) VALUES (${agent},'owner','Scout','','','key')`;
      const webhookSecret = secret();
      vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'true')
        .stubEnv('ONLEASH_GITHUB_WEBHOOK_SECRET', webhookSecret)
        .stubEnv('ONLEASH_GITHUB_APP_ID', '123')
        .stubEnv('ONLEASH_GITHUB_APP_SLUG', 'fixture')
        .stubEnv('ONLEASH_GITHUB_CLIENT_ID', 'fixture')
        .stubEnv('ONLEASH_GITHUB_CLIENT_SECRET', secret())
        .stubEnv('ONLEASH_GITHUB_WEB_ORIGIN', 'https://example.test')
        .stubEnv(
          'ONLEASH_GITHUB_PRIVATE_KEY',
          generateKeyPairSync('rsa', { modulusLength: 2048 })
            .privateKey.export({ format: 'pem', type: 'pkcs8' })
            .toString(),
        );
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        const path = new URL(url).pathname;
        const token = new Headers(init.headers).get('authorization');
        if (path === '/login/oauth/access_token')
          return Response.json({ access_token: JSON.parse(String(init.body)).code });
        if (path === '/applications/fixture/token' && init.method === 'DELETE')
          return new Response(null, { status: 204 });
        for (const { id, login, repository } of tenants) {
          const account = { id: id + 100, login, type: 'Organization' };
          if (token === 'Bearer ' + login) {
            if (path === '/user') return Response.json({ id: 1, login: 'installer' });
            if (path === '/user/installations')
              return Response.json({
                total_count: 1,
                installations: [
                  {
                    id,
                    app_id: 123,
                    account,
                    target_id: account.id,
                    target_type: account.type,
                    suspended_at: null,
                    repository_selection: 'selected',
                    permissions: { issues: 'write' },
                  },
                ],
              });
            if (path === '/user/memberships/orgs/' + login)
              return Response.json({ role: 'admin', state: 'active', organization: account });
            if (path === '/user/installations/' + id + '/repositories')
              return Response.json({
                total_count: 2,
                repositories: ['docs', 'private'].map((name, i) => ({
                  id: repository + i,
                  full_name: login + '/' + name,
                  owner: account,
                  disabled: false,
                  archived: false,
                  has_issues: true,
                  permissions: { pull: true, push: true },
                })),
              });
          }
          if (path === '/app/installations/' + id + '/access_tokens') {
            const body = JSON.parse(String(init.body));
            issued.push(
              login + ':' + body.repositories.join(',') + ':' + JSON.stringify(body.permissions),
            );
            return Response.json({ token: 'scoped-' + login });
          }
          if (token === 'Bearer scoped-' + login) {
            if (path === '/repos/' + login + '/docs')
              return Response.json({
                id: repository,
                full_name: login + '/docs',
                archived: false,
                disabled: false,
                has_issues: true,
                description: null,
              });
            if (path === '/repos/' + login + '/docs/issues/5')
              return Response.json({ id: 1005, number: 5, title: 'Issue' });
          }
        }
        throw Error('Unexpected provider call');
      });
      const [first, second] = await Promise.all([workspace('north'), workspace('south')]);
      const [north, south] = await Promise.all([
        setup(first, tenants[0]!),
        setup(second, tenants[1]!),
      ]);
      const east = await setup(first, tenants[2]!);
      for (const tenant of [north, south]) {
        expect((await tenant.unselected()).statusCode).toBe(403);
        expect((await tenant.read('github:comment')).statusCode).toBe(403);
      }
      expect((await south.read('github:issue')).statusCode).toBe(403);
      const dispatch = async (request: ReturnType<typeof north.read>, expected: number) => {
        const res = await request;
        expect(res.statusCode, res.body).toBe(202);
        expect(await runAction(sql)).toBe(true);
        const [row] =
          await sql`SELECT state,receipt FROM platform_actions a JOIN platform_action_receipts r ON r.action_id=a.id WHERE a.id=${res.json().id}`;
        expect(row).toMatchObject({ state: 'verified', receipt: { id: expected } });
      };
      await dispatch(north.read('github:issue'), 1005);
      await dispatch(south.read(), 201);
      await dispatch(east.read(), 301);
      const [binding] = await sql`SELECT id FROM platform_github_bindings WHERE installation_id=33`;
      const disconnect = (org: string) =>
        post('/organizations/' + org + '/team', owner, {
          action: 'disconnect_github',
          binding: binding!.id,
        });
      expect((await disconnect(second.organization_id)).statusCode).toBe(403);
      const queued = await east.read();
      expect(queued.statusCode).toBe(202);
      expect((await disconnect(first.organization_id)).statusCode).toBe(200);
      const replacement = await setup(first, tenants[2]!);
      expect((await east.read()).statusCode).toBe(403);
      await runAction(sql);
      expect(await sql`SELECT state FROM platform_actions WHERE id=${queued.json().id}`).toEqual([
        { state: 'cancelled' },
      ]);
      await dispatch(replacement.read(), 301);
      // Both reads were approved before the installation was removed. The
      // worker must recheck authority even if delivery races a queued action.
      const [removed, unaffected] = await Promise.all([north.read(), south.read()]);
      expect([removed.statusCode, unaffected.statusCode]).toEqual([202, 202]);
      const payload = JSON.stringify({ action: 'deleted', installation: { id: 11, app_id: 123 } });
      const deliver = () =>
        app.inject({
          method: 'POST',
          url: '/v1/platform/github/webhook',
          payload,
          headers: {
            'content-type': 'application/json',
            'x-github-event': 'installation',
            'x-hub-signature-256':
              'sha256=' + createHmac('sha256', webhookSecret).update(payload).digest('hex'),
          },
        });
      const deliveries = await Promise.all([deliver(), deliver()]);
      expect(deliveries.map((r) => r.statusCode)).toEqual([204, 204]);
      expect(await sql`SELECT payload_hash FROM platform_github_deliveries`).toHaveLength(1);
      await runAction(sql);
      await runAction(sql);
      const outcome = (id: string) => sql`SELECT a.state, r.receipt,
          EXISTS (SELECT FROM platform_action_attempts WHERE action_id=a.id) AS attempted,
          EXISTS (SELECT FROM platform_execution_usage WHERE operation_id=a.id) AS charged
        FROM platform_actions a LEFT JOIN platform_action_receipts r ON r.action_id=a.id
        WHERE a.id=${id}`;
      expect(await outcome(removed.json().id)).toEqual([
        { state: 'cancelled', receipt: null, attempted: false, charged: false },
      ]);
      expect(await outcome(unaffected.json().id)).toMatchObject([
        { state: 'verified', receipt: { id: 201 }, attempted: true, charged: true },
      ]);
      expect((await north.read()).statusCode).toBe(403);
      await dispatch(replacement.read(), 301);
      await dispatch(south.read(), 201);
      expect(issued).toEqual([
        'north:docs:{"issues":"read"}',
        'south:docs:{"metadata":"read"}',
        'east:docs:{"metadata":"read"}',
        'east:docs:{"metadata":"read"}',
        'south:docs:{"metadata":"read"}',
        'east:docs:{"metadata":"read"}',
        'south:docs:{"metadata":"read"}',
      ]);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      await app.close();
      await sql.end();
      await root`DROP SCHEMA ${root(schema)} CASCADE`;
      await root.end();
    }
  },
  20000,
);
