import { createHmac, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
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

const verify = vi.hoisted(() => vi.fn());
vi.mock('../src/github-verification.js', () => ({ verifyGithubInstallation: verify }));
const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('Workspace GitHub installation setup', () => {
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  const owner = randomBytes(32).toString('base64url'),
    admin = randomBytes(32).toString('base64url'),
    member = randomBytes(32).toString('base64url');
  let root: Database, sql: Database, app: ReturnType<typeof buildApp>;
  let workspace: string, other: string, key: string;
  beforeAll(async () => {
    root = connectDatabase(url!);
    await root`CREATE SCHEMA ${root(schema)}`;
    sql = connectDatabase(url!, schema);
    await migrate(sql);
    await sql`CREATE SEQUENCE webhook_test_ids START 100`;
    app = buildApp({
      sql,
      signingKey: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString(),
      setupSecret: 's'.repeat(40),
      publicUrl: 'https://example.com',
    });
    for (const [subject, token] of [
      ['owner', owner],
      ['admin', admin],
      ['member', member],
    ] as const) {
      await sql`INSERT INTO platform_accounts(subject) VALUES (${subject})`;
      await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES (${sha256(token)},${subject},now()+interval '1 hour')`;
    }
  });
  beforeEach(async () => {
    vi.unstubAllEnvs();
    verify.mockReset();
    vi.stubEnv('ONLEASH_GITHUB_CLIENT_ID', '');
    vi.stubEnv('ONLEASH_GITHUB_CLIENT_SECRET', '');
    vi.stubEnv('ONLEASH_GITHUB_WEB_ORIGIN', '');
    vi.stubEnv('ONLEASH_GITHUB_APP_SLUG', 'test-app').stubEnv('ONLEASH_GITHUB_APP_ID', '123');
    const org = await createOrganization(sql, 'First');
    workspace = org.organization_id;
    key = org.api_key;
    other = (await createOrganization(sql, 'Second')).organization_id;
    for (const id of [workspace, other])
      await sql`INSERT INTO platform_memberships(organization_id,subject,role)
        VALUES (${id},'owner','owner'),(${id},'admin','admin'),(${id},'member','member')`;
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await app?.close();
    await sql?.end();
    await root`DROP SCHEMA IF EXISTS ${root(schema)} CASCADE`;
    await root.end();
  });
  const post = (token: string, id: string, route: string, payload: object = {}) =>
    app.inject({
      method: 'POST',
      url: '/v1/platform/organizations/' + id + '/github/' + route,
      headers: { authorization: 'Bearer ' + token },
      payload,
    });
  async function start(token: string) {
    const res = await post(token, workspace, 'setup');
    expect(res.statusCode, res.body).toBe(200);
    const path = new URL(res.json().url);
    expect(path.origin + path.pathname).toBe('https://github.com/apps/test-app/installations/new');
    const state = path.searchParams.get('state')!;
    expect(state.split('.')[0]).toBe(workspace);
    expect(state.split('.')[1]).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Date.parse(res.json().expires_at)).toBeGreaterThan(Date.now());
    return { state, installation_id: 42 };
  }
  it('binds setup to the app, actor and workspace, consumes once and grants no access', async () => {
    const body = await start(owner);
    const callback = (token = owner, id = workspace) => post(token, id, 'callback', body);
    expect((await callback(admin)).statusCode).toBe(409);
    expect((await callback(owner, other)).statusCode).toBe(409);
    vi.stubEnv('ONLEASH_GITHUB_APP_ID', '124');
    expect((await callback()).statusCode).toBe(409);
    vi.stubEnv('ONLEASH_GITHUB_APP_ID', '123');
    const results = await Promise.all([callback(), callback()]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.statusCode === 200)?.json()).toEqual({
      status: 'pending_verification',
    });
    expect(
      await sql`SELECT installation_id::int AS id FROM platform_github_setup WHERE state_hash=${sha256(body.state)} AND consumed_at IS NOT NULL`,
    ).toEqual([{ id: 42 }]);
    expect(await sql`SELECT id FROM platform_github_bindings`).toHaveLength(0);
  });
  it('rechecks membership, rejects integrations and disables unconfigured setup', async () => {
    expect((await post(member, workspace, 'setup')).statusCode).toBe(403);
    expect((await post(key, workspace, 'setup')).statusCode).toBe(401);
    const body = await start(admin);
    await sql`UPDATE platform_memberships SET role='member' WHERE organization_id=${workspace} AND subject='admin'`;
    expect((await post(admin, workspace, 'callback', body)).statusCode).toBe(403);
    vi.stubEnv('ONLEASH_GITHUB_APP_SLUG', '');
    expect((await post(owner, workspace, 'setup')).statusCode).toBe(503);
  });
  it('rejects expired state, removed memberships and disabled workspaces', async () => {
    const body = await start(admin);
    await sql`UPDATE platform_github_setup SET expires_at=now()-interval '1 second' WHERE state_hash=${sha256(body.state)}`;
    expect((await post(admin, workspace, 'callback', body)).statusCode).toBe(409);
    const removed = await start(admin);
    await sql`DELETE FROM platform_memberships WHERE organization_id=${workspace} AND subject='admin'`;
    await sql`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${workspace},'admin','admin')`;
    expect((await post(admin, workspace, 'callback', removed)).statusCode).toBe(409);
    const disabled = await start(owner);
    await sql`UPDATE organizations SET disabled=true WHERE id=${workspace}`;
    expect((await post(owner, workspace, 'callback', disabled)).statusCode).toBe(403);
  });
  const roster = async () =>
    (
      await app.inject({
        method: 'GET',
        url: '/v1/platform/organizations/' + workspace + '/team',
        headers: { authorization: 'Bearer ' + admin },
      })
    ).json();
  it('rejects incomplete installation OAuth before issuing a setup state', async () => {
    vi.stubEnv('ONLEASH_GITHUB_WEB_ORIGIN', 'https://console.example.com');
    expect((await roster()).github_setup).toBeUndefined();
    expect((await post(admin, workspace, 'setup')).statusCode).toBe(503);
    expect(
      await sql`SELECT 1 FROM platform_github_setup WHERE organization_id=${workspace}`,
    ).toHaveLength(0);
    vi.stubEnv('ONLEASH_GITHUB_CLIENT_ID', 'client');
    vi.stubEnv('ONLEASH_GITHUB_CLIENT_SECRET', 'secret');
    expect((await roster()).github_setup).toBe(true);
    await start(admin);
  });
  it('advertises configured setup to managers and prunes stale states in bounded batches', async () => {
    expect((await roster()).github_setup).toBe(true);
    const valid = await start(owner);
    await start(admin);
    await start(admin);
    await sql`UPDATE platform_github_setup SET expires_at=now()-interval '2 hours' WHERE organization_id=${workspace} AND actor='admin'`;
    await pruneExpired(sql, 1);
    expect(
      await sql`SELECT 1 FROM platform_github_setup WHERE organization_id=${workspace} AND actor='admin'`,
    ).toHaveLength(1);
    expect((await post(owner, workspace, 'callback', valid)).statusCode).toBe(200);
    vi.stubEnv('ONLEASH_GITHUB_APP_SLUG', '');
    expect((await roster()).github_setup).toBeUndefined();
  });
  async function beginVerification() {
    vi.stubEnv('ONLEASH_GITHUB_CLIENT_ID', 'installation-client')
      .stubEnv('ONLEASH_GITHUB_CLIENT_SECRET', 'installation-secret')
      .stubEnv('ONLEASH_GITHUB_WEB_ORIGIN', 'https://console.example.com');
    const callback = await post(admin, workspace, 'callback', await start(admin));
    expect(callback.statusCode, callback.body).toBe(200);
    const url = new URL(callback.json().url);
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://console.example.com/platform/github/verify',
    );
    return { state: url.searchParams.get('state'), code: 'temporary-code' };
  }
  const verified = {
    userId: 34,
    accountId: 12,
    accountType: 'Organization',
    accountLogin: 'acme',
    repositories: [
      { id: 13, fullName: 'acme/docs', canReadIssues: true, canComment: false },
      { id: 14, fullName: 'acme/help', canReadIssues: true, canComment: true },
    ],
  };
  it('checks control once and requires explicit repository and operation consent', async () => {
    const body = await beginVerification();
    verify.mockResolvedValueOnce(verified);
    expect((await post(owner, workspace, 'verify', body)).statusCode).toBe(409);
    const r = await post(admin, workspace, 'verify', body);
    expect(r.statusCode, r.body).toBe(200);
    expect((await post(admin, workspace, 'verify', body)).statusCode).toBe(409);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledWith(
      expect.objectContaining({
        installationId: 42,
        appId: 123,
        codeVerifier: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      }),
    );
    const { review } = r.json();
    expect((await post(owner, workspace, 'review', { review })).statusCode).toBe(409);
    expect((await post(admin, workspace, 'review', { review })).json()).toMatchObject({
      accountLogin: 'acme',
      repositories: verified.repositories,
    });
    const choose = (repository_id: number, issues: boolean, comments: boolean) =>
      post(admin, workspace, 'activate', { review, repository_id, issues, comments });
    expect((await choose(999, true, false)).statusCode).toBe(403);
    expect((await choose(13, true, true)).statusCode).toBe(403);
    expect((await choose(14, false, true)).statusCode).toBe(403);
    expect(
      await sql`SELECT id FROM platform_github_bindings WHERE organization_id=${workspace}`,
    ).toHaveLength(0);
    const results = await Promise.all([choose(14, true, false), choose(14, true, false)]);
    expect(results.map((x) => x.statusCode).sort()).toEqual([200, 409]);
    expect(
      await sql`SELECT repository,repository_id::int,allow_issues,allow_comments,account_id::int,installer_id::int FROM platform_github_bindings WHERE organization_id=${workspace}`,
    ).toEqual([
      {
        repository: 'acme/help',
        repository_id: 14,
        allow_issues: true,
        allow_comments: false,
        account_id: 12,
        installer_id: 34,
      },
    ]);
  });
  it('consumes failed proofs and checks membership again after provider calls', async () => {
    const first = await beginVerification();
    verify.mockRejectedValueOnce(Error('sensitive provider data'));
    const failed = await post(admin, workspace, 'verify', first);
    expect(failed.statusCode).toBe(403);
    expect(failed.body).not.toContain('sensitive provider data');
    expect((await post(admin, workspace, 'verify', first)).statusCode).toBe(409);
    const next = await beginVerification();
    verify.mockImplementationOnce(async () => {
      await sql`UPDATE platform_memberships SET role='member' WHERE organization_id=${workspace} AND subject='admin'`;
      return verified;
    });
    expect((await post(admin, workspace, 'verify', next)).statusCode).toBe(403);
    expect(
      await sql`SELECT id FROM platform_github_bindings WHERE organization_id=${workspace}`,
    ).toHaveLength(0);
  });
  const secret = 'test-webhook-secret'.repeat(3);
  const deliver = (event: string, payload: object, signingKey = secret) => {
    const raw = JSON.stringify(payload, null, 2);
    return app.inject({
      method: 'POST',
      url: '/v1/platform/github/webhook',
      payload: raw,
      headers: {
        'content-type': 'application/json',
        'x-github-event': event,
        'x-hub-signature-256':
          'sha256=' + createHmac('sha256', signingKey).update(raw).digest('hex'),
      },
    });
  };
  it.each([
    ['installation', 'suspend'],
    ['installation', 'deleted'],
    ['installation', 'new_permissions_accepted'],
    ['repository', 'renamed'],
    ['repository', 'transferred'],
    ['repository', 'archived'],
    ['repository', 'deleted'],
    ['installation_repositories', 'removed'],
  ])('invalidates only affected installations on signed %s %s', async (event, action) => {
    vi.stubEnv('ONLEASH_GITHUB_WEBHOOK_SECRET', secret);
    const { state } = await start(owner);
    const installation = Number((await sql`SELECT nextval('webhook_test_ids') AS n`)[0]!.n);
    expect(
      (await post(owner, workspace, 'callback', { state, installation_id: installation }))
        .statusCode,
    ).toBe(200);
    const bind = () =>
      sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id) VALUES (${workspace},123,${installation},'acme/docs',13)`;
    await bind();
    await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id) VALUES (${other},123,${installation + 1000},'acme/other',99)`;
    const payload = {
      action,
      installation: { id: installation, app_id: 123 },
      ...(event === 'repository'
        ? { repository: { id: 13 } }
        : event === 'installation_repositories'
          ? { repositories_removed: [{ id: 13 }] }
          : {}),
    };
    expect((await deliver(event, payload, 'wrong')).statusCode).toBe(401);
    if (event === 'repository')
      expect((await deliver(event, { ...payload, repository: { id: 99 } })).statusCode).toBe(204);
    const active = () =>
      sql`SELECT organization_id FROM platform_github_bindings WHERE organization_id IN (${workspace},${other}) AND revoked_at IS NULL`;
    expect(await active()).toHaveLength(2);
    expect((await deliver(event, payload)).statusCode).toBe(204);
    expect(await active()).toEqual([{ organization_id: other }]);
    expect(
      await sql`SELECT 1 FROM platform_github_setup WHERE state_hash=${sha256(state)}`,
    ).toHaveLength(0);
    await bind();
    expect((await deliver(event, payload)).statusCode).toBe(204);
    expect(await active()).toHaveLength(2);
  });
});
