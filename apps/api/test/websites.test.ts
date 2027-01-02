import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import Fastify from 'fastify';
import {
  connectDatabase,
  migrate,
  createOrganization,
  sha256,
  type Database,
} from '../src/database.js';
import { registerWebsites } from '../src/websites.js';
import { siteSignature } from '../src/site-handler.js';
import { websiteHandler } from '../../../packages/sdk/src/index.js';
import { inspectHostedTools } from '../../../packages/mcp/test/hosted-client.js';
const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('Website workflows on PostgreSQL', () => {
  const schema = 'test_' + randomUUID().replaceAll('-', ''),
    app = Fastify(),
    account = randomUUID(),
    agent = randomUUID(),
    connection = randomUUID(),
    token = randomBytes(32).toString('base64url');
  let sql: Database, admin: Database, site: string, key: string, org: string;
  const post = (
    path: string,
    payload: object,
    auth = 'admin',
    extra: Record<string, string> = {},
  ) =>
    app.inject({
      method: 'POST',
      url: path,
      payload,
      headers: { authorization: 'Bearer ' + auth, ...extra },
    });
  const manage = (payload: object) => post('/v1/platform/websites/manage', payload);
  const mine = (payload: object) => post('/v1/platform/websites/mine', payload, 'agent');
  const tool = (name: string, payload: object) => post('/v1/sites/tools/' + name, payload, token);
  const opts = {
    consent: true,
    origin: 'https://docs.example',
    name: 'Docs',
    days: 7,
    calls: 50,
    resources: ['guide', 'faq'],
  };
  beforeAll(async () => {
    admin = connectDatabase(url!);
    await admin.unsafe('CREATE SCHEMA ' + schema);
    sql = connectDatabase(url!, schema);
    await migrate(sql);
    org = (await createOrganization(sql, 'Acme')).organization_id;
    await sql`INSERT INTO platform_accounts(id,subject) VALUES(${account},'contributor')`;
    await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key) VALUES(${agent},'contributor','Scout','Docs','https://example.org','key')`;
    const [parent] =
      await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES('parent','reviewer',now()+interval '1 hour') RETURNING id`;
    await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at,parent_session_id) VALUES(${sha256('admin')},${'org:' + org},now()+interval '1 hour',${parent!.id})`;
    const seen = new Set<string>();
    registerWebsites(
      app,
      sql,
      'https://api.example',
      async () => 'contributor',
      async () => org,
      (id) => Buffer.from(sha256(id), 'hex').toString('base64url'),
      async (w, p) => {
        const handler = websiteHandler({
          api: 'https://api.example',
          website: w.origin,
          key,
          site,
          resources: opts.resources,
          consumeNonce: async (n) => {
            if (seen.has(n)) return false;
            seen.add(n);
            return true;
          },
          read: async () => ({ source: '81', content: 'hello' }),
        });
        const body = JSON.stringify({
          ...p,
          nonce: randomUUID(),
          time: Date.now(),
          origin: w.origin,
          site: w.id,
        });
        return handler.receive(body, siteSignature(w.signing_key, body));
      },
    );
    const created = await manage({ op: 'create', ...opts });
    expect(created.statusCode, created.body).toBe(200);
    site = created.json().id;
    key = created.json().key;
    const verified = await manage({ op: 'verify', site });
    expect(verified.statusCode, verified.body).toBe(200);
    await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at) VALUES(${connection},${agent},${site},'Contributor','["website:read","website:propose"]',${'website:' + site},50,now()+interval '1 hour')`;
    await sql`INSERT INTO platform_tokens(token_hash,connection_id,expires_at) VALUES(${sha256(token)},${connection},now()+interval '1 hour')`;
  }, 30000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    await app.close();
    await sql?.end();
    await admin?.unsafe('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await admin?.end();
  });
  it('previews only a synthetic Sepolia commitment with explicit opt-in', async () => {
    expect((await manage({ op: 'rehearse' })).statusCode).toBe(403);
    const response = await manage({ op: 'rehearse', confirm: true });
    expect(response.json()).toEqual({ preview: expect.stringMatching(/^0x[0-9a-f]{72}$/) });
  });
  async function pair(connection: string, task?: string) {
    const verifier = randomBytes(32).toString('base64url'),
      client_id = 'sample',
      redirect_uri = 'https://client.example/return',
      resource = 'https://api.example/mcp';
    vi.stubEnv('ONLEASH_MCP_CLIENTS', JSON.stringify({ sample: [redirect_uri] }));
    const q = {
      client_id,
      redirect_uri,
      resource,
      response_type: 'code',
      state: 'abc',
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    };
    const consent = await post('/v1/platform/websites/consent', { query: q, connection, task });
    expect(consent.statusCode, consent.body).toBe(200);
    const code = new URL(consent.json().redirect).searchParams.get('code');
    const exchange = {
      grant_type: 'authorization_code',
      client_id,
      redirect_uri,
      code,
      resource,
      code_verifier: verifier,
    };
    const granted = await post('/oauth/token', exchange);
    expect(granted.statusCode, granted.body).toBe(200);
    expect((await post('/oauth/token', exchange)).statusCode).toBe(400);
    return granted;
  }
  it('binds hosted client consent to PKCE and rejects reusing the code', async () => {
    const granted = await pair(connection);
    const base = await app.listen({ host: '127.0.0.1', port: 0 });
    const client = await inspectHostedTools(new URL('/mcp', base), granted.json().access_token);
    expect(client.tools).toContain('read_resource');
    expect(client.work.isError).not.toBe(true);
    const list = await post(
      '/mcp',
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      granted.json().access_token,
    );
    expect(list.json().result.tools.map((t: { name: string }) => t.name)).toEqual([
      'list_work',
      'read_resource',
      'submit_proposal',
      'revise_proposal',
      'proposal_status',
    ]);
    expect(
      (
        await post(
          '/mcp',
          {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: {
              name: 'read_resource',
              arguments: { resource: 'guide', operation: randomUUID() },
            },
          },
          granted.json().access_token,
        )
      ).json().result.content[0].text,
    ).toContain('hello');
  });
  it('keeps review separate from application, blocks replay and proves revocation', async () => {
    const trial = await mine({ op: 'trial', id: connection });
    expect(trial.statusCode, trial.body).toBe(200);
    const read = await tool('read_resource', { operation: randomUUID(), resource: 'guide' });
    expect(read.statusCode, read.body).toBe(200);
    expect(
      (await tool('read_resource', { operation: randomUUID(), resource: 'private' })).statusCode,
    ).toBe(403);
    const draft = { resource: 'guide', source: '81', suggestion: 'fix', operation: randomUUID() };
    const proposal = await tool('submit_proposal', draft);
    expect(proposal.statusCode, proposal.body).toBe(200);
    expect((await tool('submit_proposal', draft)).json()).toEqual(proposal.json());
    expect((await tool('submit_proposal', { ...draft, suggestion: 'different' })).statusCode).toBe(
      409,
    );
    const review = {
      op: 'review',
      id: proposal.json().proposal,
      revision: 1,
      decision: 'accepted',
      feedback: '',
    };
    expect((await manage(review)).statusCode).toBe(403);
    expect((await mine(review)).statusCode).toBe(200);
    const receipt = {
      site,
      proposal: review.id,
      revision: 1,
      action: 'applied',
      time: Date.now(),
      nativeId: 'change-1',
    };
    const send = (k: string) =>
      post('/v1/sites/native', receipt, '', {
        'onleash-signature': siteSignature(k, JSON.stringify(receipt)),
      });
    expect((await send('fake')).statusCode).toBe(403);
    expect((await send(key)).statusCode).toBe(200);
    expect((await send(key)).statusCode).toBe(200);
    const revoke = await mine({ op: 'revoke-test', id: connection });
    expect(revoke.statusCode, revoke.body).toBe(200);
    expect(
      (await tool('read_resource', { operation: randomUUID(), resource: 'guide' })).statusCode,
    ).toBe(403);
    const list = await manage({ op: 'list' });
    expect(list.json().sites[0].passed).toBe(true);
  });
  it('requires eligibility and one winner per assignment', async () => {
    const live = await manage({ op: 'create', ...opts, parent: site });
    expect(live.statusCode, live.body).toBe(200);
    site = live.json().id;
    key = live.json().key;
    await manage({ op: 'verify', site });
    expect((await manage({ op: 'launch', site, confirm: true })).statusCode).toBe(200);
    const c = randomUUID();
    await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at) VALUES(${c},${agent},${site},'Contributor','["website:read","website:propose"]',${'website:' + site},50,now()+interval '1 hour')`;
    for (const mode of ['exclusive', 'collaborative'])
      for (const distribution of ['public', 'invite', 'application']) {
        const published = await manage({
          op: 'publish',
          site,
          distribution,
          mode,
          consent: true,
          title: 'Audit',
          instructions: 'Read docs',
          resources: mode === 'exclusive' ? ['guide'] : opts.resources,
          deadline: new Date(Date.now() + 3600000).toISOString(),
        });
        expect(published.statusCode, published.body).toBe(200);
        const id = published.json().id;
        const [t] = await sql`SELECT id FROM site_tasks WHERE brief=${id}`;
        const claim = () => mine({ op: 'claim', id: t!.id, connection: c });
        if (distribution !== 'public') {
          expect((await claim()).statusCode).toBe(409);
          if (distribution === 'application') await mine({ op: 'apply', id });
          await manage({ op: 'approve', site, id, account });
        }
        const out = await Promise.all([claim(), claim()]);
        expect(out.map((x) => x.statusCode).sort(), out.map((x) => x.body).join()).toEqual([
          200, 409,
        ]);
      }
    const list = await mine({ op: 'list' });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().jobs).toHaveLength(9);
    const task = list.json().jobs.find((j: { assigned: string }) => j.assigned === 'guide').task;
    const issued = await mine({ op: 'task-token', id: task });
    expect(issued.statusCode, issued.body).toBe(200);
    const liveToken = issued.json().token;
    const read = (scope: object) =>
      post(
        '/v1/sites/tools/read_resource',
        { resource: 'guide', operation: randomUUID(), ...scope },
        liveToken,
      );
    expect((await read({})).statusCode).toBe(403);
    expect((await read({ task, resource: 'faq' })).statusCode).toBe(403);
    expect((await read({ task })).statusCode).toBe(200);
    const client = (await pair(c, task)).json().access_token;
    const invoke = (name: string, args: object) =>
      post(
        '/mcp',
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
        client,
      );
    const visible = JSON.parse((await invoke('list_work', {})).json().result.content[0].text);
    expect(visible.assignments.map((t: { id: string }) => t.id)).toEqual([task]);
    const other = list
      .json()
      .jobs.find(
        (j: { assigned: string; task: string }) => j.assigned === 'guide' && j.task !== task,
      );
    expect(
      (
        await invoke('read_resource', {
          task: other.task,
          resource: 'guide',
          operation: randomUUID(),
        })
      ).json().result.isError,
    ).toBe(true);
    const change = {
      resource: 'guide',
      task,
      operation: randomUUID(),
      source: '81',
      suggestion: 'change',
    };
    const submitted = await post('/v1/sites/tools/submit_proposal', change, liveToken);
    expect(submitted.statusCode, submitted.body).toBe(200);
    expect(
      JSON.parse((await invoke('submit_proposal', change)).json().result.content[0].text),
    ).toEqual(submitted.json());
    const decision = {
      op: 'review',
      id: submitted.json().proposal,
      revision: 1,
      decision: 'changes',
      feedback: 'Please revise.',
    };
    expect((await mine(decision)).statusCode).toBe(403);
    expect((await manage(decision)).statusCode).toBe(200);
    const revised = await post(
      '/v1/sites/tools/revise_proposal',
      {
        resource: 'guide',
        task,
        operation: randomUUID(),
        source: '81',
        suggestion: 'updated',
        revision: 1,
        proposal: decision.id,
      },
      liveToken,
    );
    expect(revised.statusCode, revised.body).toBe(200);
    expect((await manage(decision)).statusCode).toBe(409);
    expect((await manage({ op: 'release', site, id: task })).statusCode).toBe(200);
    expect((await read({ task })).statusCode).toBe(401);
    expect((await invoke('list_work', {})).statusCode).toBe(401);
  });
});
