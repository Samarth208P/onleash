import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { buildApp } from '../src/app.js';
import {
  connectDatabase,
  createOrganization,
  migrate,
  sha256,
  type Database,
} from '../src/database.js';
import { runAction } from '../src/services/actions/index.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('MCP pairing across two workspaces', () => {
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  let admin: Database, sql: Database, app: ReturnType<typeof buildApp>;
  let owner: string, agent: string;
  const base = '/v1/platform';
  const post = (path: string, token: string, payload: object = {}) =>
    app.inject({
      method: 'POST',
      url: base + path,
      payload,
      headers: {
        ...(token ? { authorization: 'Bearer ' + token } : {}),
        'idempotency-key': randomUUID(),
      },
    });
  const pair = (id: string, token = owner) => post('/owner/connections/' + id + '/mcp-pair', token);
  const exchange = (code: string) => post('/mcp/exchange', '', { code });
  const provider = vi.fn(async (path: string, init: RequestInit) => {
    if (path === 'https://api.github.com/app/installations/41/access_tokens') {
      expect(JSON.parse(String(init.body))).toEqual({
        repositories: ['notes'],
        permissions: { metadata: 'read' },
      });
      return Response.json({ token: 'mock-installation-token' });
    }
    if (path === 'https://api.github.com/repos/west/notes') {
      return Response.json({
        id: 410,
        full_name: 'west/notes',
        description: null,
        archived: false,
        disabled: false,
        has_issues: true,
      });
    }
    throw Error('Unexpected provider request');
  });
  async function connect(repo: string, installation: number) {
    const org = await createOrganization(sql, 'Workspace ' + installation);
    await sql`INSERT INTO platform_github_bindings(organization_id,app_id,installation_id,repository,repository_id)
      VALUES (${org.organization_id},123,${installation},${repo},${installation * 10})`;
    const event = await post('/events', org.api_key, {
      name: 'Read metadata',
      description: 'Inspect the selected repository',
      kind: 'task',
      resource: 'github:' + repo,
      expires_at: new Date(Date.now() + 3600000).toISOString(),
      roles: [{ name: 'Reader', permissions: ['github:repo'], max_calls: 3 }],
    });
    expect(event.statusCode, event.body).toBe(201);
    const grant = {
      agent_id: agent,
      event_id: event.json().id,
      role: 'Reader',
      max_calls: 2,
      consent: true,
    };
    expect((await post('/connections', owner, { ...grant, consent: false })).statusCode).toBe(400);
    expect((await post('/connections', owner, { ...grant, max_calls: 4 })).statusCode).toBe(403);
    const accepted = await post('/connections', owner, grant);
    expect(accepted.statusCode, accepted.body).toBe(201);
    return {
      connection_id: accepted.json().connection_id as string,
      repo,
      organization_id: org.organization_id,
    };
  }
  beforeAll(async () => {
    admin = connectDatabase(url!);
    await admin`CREATE SCHEMA ${admin(schema)}`;
    sql = connectDatabase(url!, schema);
    await migrate(sql);
    vi.stubGlobal('fetch', provider);
    vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'true')
      .stubEnv('ONLEASH_GITHUB_APP_ID', '123')
      .stubEnv(
        'ONLEASH_GITHUB_PRIVATE_KEY',
        generateKeyPairSync('rsa', { modulusLength: 2048 })
          .privateKey.export({ format: 'pem', type: 'pkcs8' })
          .toString(),
      );
    app = buildApp({
      sql,
      publicUrl: 'https://leash.example',
      setupSecret: 's'.repeat(48),
      signingKey: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString(),
    });
    const wallet = privateKeyToAccount(generatePrivateKey());
    const challenge = (await post('/auth/challenge', '', { address: wallet.address })).json();
    owner = (
      await post('/auth/verify', '', {
        challenge_id: challenge.challenge_id,
        signature: await wallet.signMessage({ message: challenge.message }),
      })
    ).json().token;
    const keys = generateKeyPairSync('ed25519');
    const proof = (
      await post('/agents/challenge', owner, {
        name: 'Scoped reader',
        description: 'Reads repository metadata',
        endpoint: 'https://agent.example',
        public_key: keys.publicKey.export({ format: 'pem', type: 'spki' }).toString(),
      })
    ).json();
    const registered = await post('/agents', owner, {
      challenge_id: proof.challenge_id,
      signature: sign(null, Buffer.from(proof.message), keys.privateKey).toString('base64url'),
    });
    expect(registered.statusCode, registered.body).toBe(201);
    agent = registered.json().id;
  });
  beforeEach(() => {
    provider.mockClear();
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await app?.close();
    await sql?.end();
    if (admin) await admin`DROP SCHEMA IF EXISTS ${admin(schema)} CASCADE`;
    await admin?.end();
  });
  it('rejects elapsed codes and grants with a revoked workspace binding', async () => {
    const c = await connect('north/notes', 40);
    const expired = await pair(c.connection_id);
    expect(expired.statusCode, expired.body).toBe(200);
    const { code, expires_at } = expired.json();
    expect(Date.parse(expires_at) - Date.now()).toBeLessThanOrEqual(60000);
    await sql`UPDATE platform_tokens SET expires_at=now()-interval '1 second' WHERE token_hash=${'pair:' + sha256(code)}`;
    expect((await exchange(code)).statusCode).toBe(403);
    const pending = (await pair(c.connection_id)).json();
    await sql`UPDATE platform_github_bindings SET revoked_at=now() WHERE organization_id=${c.organization_id}`;
    expect((await exchange(pending.code)).statusCode).toBe(403);
    expect((await pair(c.connection_id)).statusCode).toBe(404);
    expect(
      await sql`SELECT 1 FROM platform_tokens WHERE connection_id=${c.connection_id} AND token_hash LIKE 'mcp:%'`,
    ).toHaveLength(0);
    expect(provider).not.toHaveBeenCalled();
  });
  it('exchanges once for the exact consented connection and isolates actions, receipts and revocation', async () => {
    const west = await connect('west/notes', 41),
      east = await connect('east/notes', 42);
    const { code } = (await pair(west.connection_id)).json();
    expect(
      (
        await post('/mcp/exchange', '', {
          code,
          organization_id: east.organization_id,
          connection_id: east.connection_id,
        })
      ).statusCode,
    ).toBe(400);
    const race = await Promise.all([exchange(code), exchange(code)]);
    expect(race.map((r) => r.statusCode).sort()).toEqual([200, 403]);
    expect((await exchange(code)).statusCode).toBe(403);
    const token = race.find((r) => r.statusCode === 200)!.json().access_token;
    const other = (await exchange((await pair(east.connection_id)).json().code)).json()
      .access_token;
    const read = {
      action: 'github:repo',
      connection_id: west.connection_id,
      repo: west.repo,
      access_token: token,
    };
    const submit = (changes: object = {}) => post('/mcp/actions', token, { ...read, ...changes });
    expect((await submit({ connection_id: east.connection_id, repo: east.repo })).statusCode).toBe(
      403,
    );
    expect((await submit({ repo: east.repo })).statusCode).toBe(403);
    expect((await submit({ action: 'github:issue', issue: 1 })).statusCode).toBe(403);
    expect((await submit({ access_token: other })).statusCode).toBe(403);
    expect(provider).not.toHaveBeenCalled();
    const proposal = await submit();
    expect(proposal.statusCode, proposal.body).toBe(202);
    const status = (credential: string) =>
      app.inject({
        method: 'GET',
        url: base + '/mcp/actions/' + proposal.json().id,
        headers: { authorization: 'Bearer ' + credential },
      });
    await runAction(sql);
    expect((await status(token)).json()).toMatchObject({ state: 'verified', receipt: { id: 410 } });
    expect(provider).toHaveBeenCalledTimes(2);
    expect((await status(other)).statusCode).toBe(404);
    expect((await post('/mcp/revoke', token)).statusCode).toBe(200);
    expect((await status(token)).statusCode).toBe(404);
    expect((await submit()).statusCode).toBe(403);
    expect(
      (
        await post('/mcp/actions', other, {
          ...read,
          connection_id: east.connection_id,
          repo: east.repo,
          access_token: other,
        })
      ).statusCode,
    ).toBe(202);
  });
});
