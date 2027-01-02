import { retentionCommand } from '../src/retention-command.js';
import { keyRetention } from '../src/key-retention.js';
import { duringRevocation } from './during-revocation.js';
import { decisionRetention } from '../src/decision-retention.js';
import { inspectHistoricalProof, verifyProof } from '@leash/agent';
import { trialRotation } from './rotation-client.js';
import { installationBudget } from '../src/services/actions/budget.js';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { buildApp } from '../src/app.js';
import { edgeHeader, vercelIngress } from '@leash/shared/ingress';
import {
  connectDatabase,
  createOrganization,
  migrate,
  pruneExpired,
  type Database,
} from '../src/database.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!databaseUrl)('Reusable agent platform with real PostgreSQL', () => {
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  let admin: Database, sql: Database, app: ReturnType<typeof buildApp>;
  let org: Awaited<ReturnType<typeof createOrganization>>, other: typeof org;
  let ownerToken: string, strangerToken: string;
  const operator = privateKeyToAccount(generatePrivateKey());
  const base = '/v1/platform';
  const headers = (token: string) => ({ authorization: `Bearer ${token}` });
  const post = (path: string, token: string, payload: object, key?: string) =>
    app.inject({
      method: 'POST',
      url: base + path,
      headers: { ...headers(token), ...(key ? { 'idempotency-key': key } : {}) },
      payload,
    });
  const get = (path: string, token: string) =>
    app.inject({ method: 'GET', url: base + path, headers: headers(token) });
  async function login(account = operator) {
    const c = (await post('/auth/challenge', '', { address: account.address })).json();
    const response = await post('/auth/verify', '', {
      challenge_id: c.challenge_id,
      signature: await account.signMessage({ message: c.message }),
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json().token as string;
  }
  async function agent(session = ownerToken) {
    const keys = generateKeyPairSync('ed25519');
    const input = {
      name: 'Research agent',
      description: 'Reads public repositories',
      endpoint: 'https://agent.example',
      public_key: keys.publicKey.export({ format: 'pem', type: 'spki' }).toString(),
    };
    const c = (await post('/agents/challenge', session, input)).json();
    const proof = {
      challenge_id: c.challenge_id,
      signature: sign(null, Buffer.from(c.message), keys.privateKey).toString('base64url'),
    };
    const response = await post('/agents', session, proof);
    expect(response.statusCode, response.body).toBe(201);
    return { id: response.json().id as string, proof, input, keys };
  }
  async function event(workspace = org) {
    const input = {
      name: 'Agent hackathon',
      description: 'Research the approved repository',
      kind: 'hackathon',
      resource: 'event:repo-research',
      expires_at: new Date(Date.now() + 86400000).toISOString(),
      redirect_uri: 'https://organizer.example/callback',
      roles: [
        { name: 'Researcher', permissions: ['tasks:read', 'submissions:write'], max_calls: 2 },
      ],
    };
    const response = await post('/events', workspace.api_key, input);
    expect(response.statusCode, response.body).toBe(201);
    return response.json();
  }
  async function connected(
    session = ownerToken,
    workspace = org,
    existing?: Awaited<ReturnType<typeof agent>>,
  ) {
    const a = existing ?? (await agent(session)),
      e = await event(workspace);
    const response = await post('/connections', session, {
      agent_id: a.id,
      event_id: e.id,
      role: 'Researcher',
      max_calls: 2,
      consent: true,
    });
    expect(response.statusCode, response.body).toBe(201);
    const id = response.json().connection_id as string;
    const credential = await post(`/owner/connections/${id}/token`, session, {});
    expect(credential.statusCode, credential.body).toBe(200);
    return { id, a, e, token: credential.json().access_token as string };
  }
  it('waits for an in-flight revocation before issuing an owner token', async () => {
    const grant = await connected();
    expect(
      await duringRevocation(
        sql,
        grant.id,
        async () => (await post(`/owner/connections/${grant.id}/token`, ownerToken, {})).statusCode,
      ),
    ).toBe(404);
    expect(await sql`SELECT 1 FROM platform_tokens WHERE connection_id=${grant.id}`).toHaveLength(
      1,
    );
  });

  it('waits for an in-flight revocation before exchanging a handoff code', async () => {
    const grant = await connected();
    const verifier = randomBytes(32).toString('base64url');
    const session = (
      await post('/connect-sessions', org.api_key, {
        event_id: grant.e.id,
        role: 'Researcher',
        redirect_uri: grant.e.redirect_uri,
        state: randomBytes(32).toString('base64url'),
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      })
    ).json();
    const consent = await post('/connections', ownerToken, {
      agent_id: grant.a.id,
      event_id: grant.e.id,
      role: 'Researcher',
      max_calls: 2,
      consent: true,
      session_id: session.id,
    });
    const code = new URL(consent.json().redirect_to).searchParams.get('code');
    expect(
      await duringRevocation(
        sql,
        grant.id,
        async () =>
          (
            await post('/exchange', org.api_key, {
              code,
              code_verifier: verifier,
              redirect_uri: grant.e.redirect_uri,
            })
          ).statusCode,
      ),
    ).toBe(403);
    expect(await sql`SELECT 1 FROM platform_tokens WHERE connection_id=${grant.id}`).toHaveLength(
      1,
    );
    expect(
      await sql`SELECT 1 FROM platform_codes WHERE session_id=${session.id} AND consumed_at IS NULL`,
    ).toHaveLength(1);
  });

  it('serializes the last connected-agent seat and reuses a seat across events', async () => {
    const grants = [];
    for (let i = 0; i < 4; i++) grants.push(await connected());
    const extra = await connected(ownerToken, org, grants[0]!.a);
    const candidates = await Promise.all([agent(), agent()]);
    const target = await event();
    const connect = (id: string) =>
      post('/connections', ownerToken, {
        agent_id: id,
        event_id: target.id,
        role: 'Researcher',
        max_calls: 2,
        consent: true,
      });
    const race = await Promise.all(candidates.map((a) => connect(a.id)));
    expect(race.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    const blocked = candidates[race.findIndex((r) => r.statusCode === 409)]!;
    await sql`UPDATE platform_connections SET revoked_at=now() WHERE id=${extra.id}`;
    expect((await connect(blocked.id)).statusCode).toBe(409);
    await sql`UPDATE platform_connections SET revoked_at=now() WHERE id=${grants[0]!.id}`;
    expect((await connect(blocked.id)).statusCode).toBe(201);
  });

  const authorize = (
    c: { id: string; token: string },
    key: string,
    extra: object = {},
    workspace = org,
  ) =>
    post(
      '/authorize',
      workspace.api_key,
      {
        connection_id: c.id,
        access_token: c.token,
        action: 'tasks:read',
        resource: 'event:repo-research',
        ...extra,
      },
      key,
    );
  it('expires standalone decisions only after grant closure and replay protection', async () => {
    const closed = await connected();
    const foreign = await connected(ownerToken, other, closed.a);
    const active = await connected(ownerToken, org, closed.a);
    const subject = operator.address.toLowerCase();
    for (const grant of [closed, foreign, active]) {
      const workspace = grant === foreign ? other : org;
      expect((await authorize(grant, 'allowed-one', {}, workspace)).json().allowed).toBe(true);
      expect(
        (await authorize(grant, 'denied-one', { action: 'admin:write' }, workspace)).json().allowed,
      ).toBe(false);
    }
    const jobDecision = randomUUID();
    const action = randomUUID();
    await sql`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason)
      VALUES (${jobDecision},${closed.id},'job','hash','research:run','resource',true,'allowed'),
        (${action},${closed.id},'action','hash','github:issue','resource',true,'dispatch')`;
    await sql`INSERT INTO platform_jobs(id,organization_id,connection_id,agent_id,decision_id,token_hash,idempotency_key,repo,state,expires_at)
      VALUES (gen_random_uuid(),${org.organization_id},${closed.id},${closed.a.id},${jobDecision},'fixture','job','example/fixture','cancelled',now())`;
    await sql`INSERT INTO platform_actions(id,organization_id,connection_id,agent_id,token_hash,installation,policy_version,idempotency_key,action,repo,digest,state,expires_at)
      VALUES (${action},${org.organization_id},${closed.id},${closed.a.id},'fixture','123:11',1,'action','github:issue','example/fixture','digest','verified',now())`;
    await sql`UPDATE platform_decisions SET created_at=now()-interval '721 hours'`;
    await sql`UPDATE platform_connections SET revoked_at=now()-interval '721 hours' WHERE id IN (${closed.id},${foreign.id})`;
    const preview = () => decisionRetention(sql, subject, closed.a.id, org.organization_id);
    const apply = () =>
      decisionRetention(sql, subject, closed.a.id, org.organization_id, {
        mode: 'apply',
        hold: false,
        workspaceHold: false,
        batch: 1,
      });
    expect((await preview()).decisions).toBe(0);
    await sql`DELETE FROM platform_tokens WHERE connection_id IN (${closed.id},${foreign.id})`;
    await sql`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason)
      VALUES (gen_random_uuid(),${closed.id},'fresh','hash','read','resource',false,'inactive')`;
    expect((await preview()).decisions).toBe(2);
    await expect(
      decisionRetention(sql, subject, closed.a.id, org.organization_id, {
        mode: 'apply',
        hold: false,
      }),
    ).rejects.toThrow('hold');
    expect(
      (await decisionRetention(sql, 'other', closed.a.id, org.organization_id)).decisions,
    ).toBe(0);
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM platform_connections WHERE id=${closed.id} FOR UPDATE`;
      expect((await apply()).decisions).toBe(0);
    });
    expect((await apply()).decisions).toBe(1);
    expect((await apply()).decisions).toBe(1);
    expect((await apply()).decisions).toBe(0);
    expect(
      await sql`SELECT id FROM platform_decisions WHERE connection_id=${foreign.id}`,
    ).toHaveLength(2);
    expect(
      await sql`SELECT idempotency_key FROM platform_decisions WHERE connection_id=${closed.id} ORDER BY idempotency_key`,
    ).toEqual([
      { idempotency_key: 'action' },
      { idempotency_key: 'fresh' },
      { idempotency_key: 'job' },
    ]);
    expect((await authorize(active, 'allowed-one')).json().replay).toBe(true);
    expect((await authorize(closed, 'allowed-one')).statusCode).toBe(403);
  });
  beforeAll(async () => {
    admin = connectDatabase(databaseUrl!);
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    sql = connectDatabase(databaseUrl!, schema);
    await migrate(sql);
  });
  beforeEach(async () => {
    await app?.close();
    await sql`TRUNCATE organizations,platform_agents,platform_challenges,platform_sessions,rate_buckets CASCADE`;
    org = await createOrganization(sql, 'Hackathon organizer');
    other = await createOrganization(sql, 'Other organizer');
    app = testApp();
    ownerToken = await login();
    strangerToken = await login(privateKeyToAccount(generatePrivateKey()));
  });
  function testApp(ingress?: ReturnType<typeof vercelIngress>) {
    return buildApp({
      ingress,
      sql,
      signingKey: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString(),
      setupSecret: 's'.repeat(48),
      publicUrl: 'https://leash.example',
      organizationRateLimit: 1000,
    });
  }

  it('isolates two workspaces behind one web server across source and account limits', async () => {
    const ingress = vercelIngress({
      VERCEL: '1',
      LEASH_WEB_INGRESS_SECRET: randomBytes(32).toString('hex'),
    })!;
    await app.close();
    app = testApp(ingress);
    const first = '2001:0db8:0:0:0:0:0:10';
    const second = '192.0.2.11';
    const peer = '192.0.2.12';
    function request(ip: string, route: string, body?: object, token?: string) {
      const method = body ? 'POST' : 'GET';
      const url = base + route;
      return app.inject({
        method,
        url,
        remoteAddress: peer,
        headers: {
          [edgeHeader]: peer,
          ...ingress.forward(ip, method, url),
          ...(token ? headers(token) : {}),
        },
        ...(body ? { payload: body } : {}),
      });
    }
    async function signIn(ip: string, wallet: typeof operator) {
      const challenge = await request(ip, '/auth/challenge', { address: wallet.address });
      expect(challenge.statusCode).toBe(200);
      const { challenge_id, message } = challenge.json();
      return request(ip, '/auth/verify', {
        challenge_id,
        signature: await wallet.signMessage({ message }),
      });
    }
    const neighbor = privateKeyToAccount(generatePrivateKey());
    const firstSession = await signIn(first, operator);
    const secondSession = await signIn(second, neighbor);
    for (const [ip, session, name] of [
      [first, firstSession, 'North'],
      [second, secondSession, 'South'],
    ] as const) {
      expect(session.statusCode).toBe(200);
      expect((await request(ip, '/organizations', { name }, session.json().token)).statusCode).toBe(
        201,
      );
    }
    const directSource = '2001:db8::10';
    const firstId = ingress.resolve(directSource, undefined, 'POST', base + '/auth/challenge')!;
    const sourceBucket = 'auth:start:' + createHash('sha256').update(firstId).digest('hex');
    const accountBucket =
      'auth:account:' + (await get('/organizations', ownerToken)).json().account_id;
    // Repeat once if the database clock rolls into the next minute.
    for (const [bucket, limit, attempt] of [
      [sourceBucket, 60, () => request(first, '/auth/challenge', { address: operator.address })],
      [accountBucket, 10, () => signIn(second, operator)],
    ] as const) {
      let status = 0;
      for (let retry = 0; retry < 2 && status !== 429; retry++) {
        const changed =
          await sql`UPDATE rate_buckets SET count=${limit - 1},window_start=date_trunc('minute',now()) WHERE subject=${bucket}`;
        expect(changed.count).toBe(1);
        const lastAllowed =
          bucket === sourceBucket
            ? await app.inject({
                method: 'POST',
                url: base + '/auth/challenge',
                headers: { [edgeHeader]: directSource },
                payload: { address: operator.address },
              })
            : await signIn(second, operator);
        expect(lastAllowed.statusCode).toBe(200);
        status = (await attempt()).statusCode;
      }
      expect(status).toBe(429);
      const login = await signIn(second, neighbor);
      expect(login.statusCode).toBe(200);
      const list = await request(second, '/organizations', undefined, login.json().token);
      expect(list.json().items).toEqual([expect.objectContaining({ name: 'South' })]);
    }
  });
  it('shares source limits across sign-in methods while keeping other sources independent', async () => {
    const address = operator.address;
    await sql`UPDATE rate_buckets SET count=60, window_start=date_trunc('minute',now()) WHERE subject LIKE 'auth:start:%'`;
    expect((await post('/auth/passkeys/login/start', '', {})).statusCode).toBe(429);
    expect((await post('/auth/challenge', '', { address })).statusCode).toBe(429);
    const otherSource = await app.inject({
      method: 'POST',
      url: base + '/auth/challenge',
      remoteAddress: '192.0.2.8',
      payload: { address },
    });
    expect(otherSource.statusCode).toBe(200);
  });

  it('applies the API-wide ceiling to the same source through direct and relayed requests', async () => {
    const ingress = vercelIngress({
      VERCEL: '1',
      LEASH_WEB_INGRESS_SECRET: randomBytes(32).toString('hex'),
    })!;
    await app.close();
    app = testApp(ingress);
    const url = base + '/capabilities';
    const source = '192.0.2.1';
    const relay = (ip: string) =>
      app.inject({
        method: 'GET',
        url,
        headers: { [edgeHeader]: '192.0.2.3', ...ingress.forward(ip, 'GET', url) },
      });
    for (let i = 0; i < 120; i++) expect((await relay(source)).statusCode).toBe(200);
    const direct = await app.inject({
      method: 'GET',
      url,
      headers: { [edgeHeader]: source, 'x-forwarded-for': '192.0.2.2' },
    });
    expect(direct.statusCode).toBe(429);
    expect((await relay('192.0.2.2')).statusCode).toBe(200);
  });

  it('charges failed verification separately and rejects excess attempts before consuming a challenge', async () => {
    const c = (await post('/auth/challenge', '', { address: operator.address })).json();
    const proof = {
      challenge_id: c.challenge_id,
      signature: await operator.signMessage({ message: c.message }),
    };
    await sql`UPDATE rate_buckets SET count=59, window_start=date_trunc('minute',now()) WHERE subject LIKE 'auth:finish:%'`;
    expect(
      (await post('/auth/passkeys/login/finish', '', { id: randomUUID(), response: { id: 'bad' } }))
        .statusCode,
    ).toBe(403);
    expect((await post('/auth/verify', '', proof)).statusCode).toBe(429);
    await sql`UPDATE rate_buckets SET window_start=now()-interval '2 minutes' WHERE subject LIKE 'auth:finish:%'`;
    expect((await post('/auth/verify', '', proof)).statusCode).toBe(200);
  });

  it('denies an over-budget account before issuing a session and allows another owner', async () => {
    const subject = operator.address.toLowerCase();
    await sql`UPDATE rate_buckets SET count=10, window_start=date_trunc('minute',now())
      WHERE subject='auth:account:' || (SELECT id::text FROM platform_accounts WHERE subject=${subject})`;
    const c = (await post('/auth/challenge', '', { address: operator.address })).json();
    const response = await post('/auth/verify', '', {
      challenge_id: c.challenge_id,
      signature: await operator.signMessage({ message: c.message }),
    });
    expect(response.statusCode).toBe(429);
    expect(await sql`SELECT 1 FROM platform_sessions WHERE owner=${subject}`).toHaveLength(1);
    await login(privateKeyToAccount(generatePrivateKey()));
  });

  afterAll(async () => {
    await app?.close();
    await sql?.end();
    await admin?.unsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin?.end();
  });

  it('binds sign-in to a one-use, expiring challenge and signs out the stored session', async () => {
    const c = (await post('/auth/challenge', '', { address: operator.address })).json();
    expect(c.message).toContain('Audience: https://leash.example');
    const wrong = privateKeyToAccount(generatePrivateKey());
    expect(
      (
        await post('/auth/verify', '', {
          challenge_id: c.challenge_id,
          signature: await wrong.signMessage({ message: c.message }),
        })
      ).statusCode,
    ).toBe(403);
    const payload = {
      challenge_id: c.challenge_id,
      signature: await operator.signMessage({ message: c.message }),
    };
    const responses = await Promise.all([
      post('/auth/verify', '', payload),
      post('/auth/verify', '', payload),
    ]);
    expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 403]);
    const expired = (await post('/auth/challenge', '', { address: operator.address })).json();
    await sql`UPDATE platform_challenges SET expires_at=now()-interval '1 second' WHERE id=${expired.challenge_id}`;
    expect(
      (
        await post('/auth/verify', '', {
          challenge_id: expired.challenge_id,
          signature: await operator.signMessage({ message: expired.message }),
        })
      ).statusCode,
    ).toBe(403);
    await post('/auth/logout', ownerToken, {});
    expect((await get('/agents', ownerToken)).statusCode).toBe(401);
  });
  it('preserves individual pauses across emergency stops and resumes only the selected agent', async () => {
    const [paused, active, disabled, unrelated] = await Promise.all([
      connected(),
      connected(),
      connected(),
      connected(strangerToken),
    ]);
    type Grant = Awaited<ReturnType<typeof connected>>;
    const profile = async (grant: Grant) => (await get('/agents/' + grant.a.id, ownerToken)).json();
    const change = async (grant: Grant, operation: string, status = 200, token = ownerToken) => {
      const response = await post('/agents/' + grant.a.id + '/' + operation, token, {});
      expect(response.statusCode, response.body).toBe(status);
    };
    async function expectStopped(grant: Grant) {
      expect((await authorize(grant, randomUUID())).json()).toMatchObject({
        allowed: false,
        reason: 'inactive',
      });
      expect(
        (await post('/owner/connections/' + grant.id + '/token', ownerToken, {})).statusCode,
      ).toBe(404);
    }
    await change(paused, 'pause');
    const pausedAt = (await profile(paused)).paused_at;
    expect(pausedAt).toEqual(expect.any(String));
    await change(paused, 'resume', 404, strangerToken);
    await change(active, 'pause', 404, strangerToken);
    await expectStopped(paused);
    expect((await authorize(active, randomUUID())).json().allowed).toBe(true);
    await change(disabled, 'disable');
    const disabledAt = (await profile(disabled)).disabled_at;
    expect(disabledAt).toEqual(expect.any(String));

    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await post('/owner/pause', ownerToken, {})).statusCode).toBe(200);
      expect((await profile(paused)).paused_at).toBe(pausedAt);
      expect(await profile(disabled)).toMatchObject({ paused_at: null, disabled_at: disabledAt });
      await Promise.all([paused, active, disabled].map(expectStopped));
      expect((await authorize(unrelated, randomUUID())).json().allowed).toBe(true);
    }
    await change(active, 'resume');
    expect((await authorize(active, randomUUID())).json().allowed).toBe(true);
    await expectStopped(paused);
    await change(disabled, 'resume', 404);
    await expectStopped(disabled);
    await change(paused, 'resume');
    expect((await authorize(paused, randomUUID())).json().allowed).toBe(true);
  });
  it('rotates an external agent over HTTP and requires fresh consent for the next grant', async () => {
    const first = await event(),
      second = await event();
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const trial = await trialRotation(
      address,
      ownerToken,
      operator.address.toLowerCase(),
      org.api_key,
      first.id,
      second.id,
      async () => {
        const [row] = await sql`SELECT clock_timestamp() AS captured`;
        return row!.captured.getTime();
      },
    );
    const { receipt, job, observedAt, history, prior, current } = trial;
    expect(inspectHistoricalProof(receipt, job, observedAt, history, [])).toEqual({
      key_id: prior.id,
      compromised: false,
    });
    expect(
      inspectHistoricalProof(receipt, job, observedAt, history, [
        {
          key_id: prior.id,
          from: prior.valid_from,
          until: prior.retired_at,
        },
      ]),
    ).toEqual({ key_id: prior.id, compromised: true });
    expect(() => verifyProof(receipt, job, current.public_key)).toThrow();
    expect(() =>
      inspectHistoricalProof(receipt, job, Date.parse(current.valid_from), history, []),
    ).toThrow();
  });
  it('expires retired keys without allowing reuse or exposing another owner', async () => {
    const a = await agent();
    const account = (await get('/me', ownerToken)).json().owner_id;
    const other = (await get('/me', strangerToken)).json().owner_id;
    const old = generateKeyPairSync('ed25519');
    const key = old.publicKey.export({ format: 'pem', type: 'spki' }).toString();
    await sql`INSERT INTO platform_agent_keys(agent_id,public_key,valid_from,retired_at)
      VALUES (${a.id},${key},now()-interval '800 hours',now()-interval '720 hours'),
             (${a.id},'recent',now()-interval '800 hours',now()-interval '719 hours')`;
    const args = ['keys', account, a.id];
    const apply = () => retentionCommand(sql, [...args, '--apply', '--agent-cleared']);
    await expect(retentionCommand(sql, ['keys', other, a.id])).rejects.toThrow('scope');
    await expect(retentionCommand(sql, [...args, '--apply'])).rejects.toThrow('Usage');
    await expect(keyRetention(sql, 'owner', a.id, { mode: 'apply' })).rejects.toThrow('hold');
    expect(await retentionCommand(sql, args)).toEqual({ applied: false, keys: 1 });
    await expect(sql`DELETE FROM platform_agent_keys WHERE public_key=${key}`).rejects.toThrow();
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM platform_agent_keys WHERE public_key=${key} FOR UPDATE`;
      expect(await apply()).toEqual({ applied: true, keys: 0 });
    });
    expect(await apply()).toEqual({ applied: true, keys: 1 });
    expect(await apply()).toEqual({ applied: true, keys: 0 });
    expect(await sql`SELECT id FROM platform_agent_keys WHERE public_key=${key}`).toHaveLength(0);
    expect((await get('/agents/' + a.id, ownerToken)).json().keys).toHaveLength(2);
    const reg = (
      await post('/agents/challenge', strangerToken, { ...a.input, public_key: key })
    ).json();
    expect(
      (
        await post('/agents', strangerToken, {
          challenge_id: reg.challenge_id,
          signature: sign(null, Buffer.from(reg.message), old.privateKey).toString('base64url'),
        })
      ).statusCode,
    ).toBe(409);
    await expect(
      sql`UPDATE platform_agents SET public_key=${key} WHERE id=${a.id}`,
    ).rejects.toThrow();
    expect((await get('/agents/' + a.id, ownerToken)).json().public_key).toBe(a.input.public_key);
  });
  it('replaces a lost external key without transferring the old grant', async () => {
    const lost = await connected();
    const path = '/agents/' + lost.a.id;
    const replacement = generateKeyPairSync('ed25519');
    const challenge = (
      await post(path + '/keys/challenge', ownerToken, {
        public_key: replacement.publicKey.export({ format: 'pem', type: 'spki' }).toString(),
      })
    ).json();
    const signature = sign(null, Buffer.from(challenge.message), replacement.privateKey).toString(
      'base64url',
    );
    const rotation = await post(path + '/keys/rotate', ownerToken, {
      challenge_id: challenge.challenge_id,
      signature,
      previous_signature: signature,
    });
    expect(rotation.statusCode).toBe(403);
    expect((await post(path + '/disable', ownerToken, {})).statusCode).toBe(200);
    expect((await post(path + '/resume', ownerToken, {})).statusCode).toBe(404);
    const fresh = await connected();
    expect(fresh.a.id).not.toBe(lost.a.id);
    expect((await authorize(lost, randomUUID())).json().allowed).toBe(false);
    expect((await authorize(fresh, randomUUID())).json().allowed).toBe(true);
  });
  it('pauses every owned agent and rotates an external key only with both proofs', async () => {
    const c = await connected();
    expect((await post('/owner/pause', ownerToken, {})).statusCode).toBe(200);
    expect((await authorize(c, randomUUID())).json().allowed).toBe(false);
    const path = '/agents/' + c.a.id;
    await post(path + '/resume', ownerToken, {});
    const next = generateKeyPairSync('ed25519');
    const challenge = (
      await post(path + '/keys/challenge', ownerToken, {
        public_key: next.publicKey.export({ format: 'pem', type: 'spki' }).toString(),
      })
    ).json();
    const proof = {
      challenge_id: challenge.challenge_id,
      signature: sign(null, Buffer.from(challenge.message), next.privateKey).toString('base64url'),
      previous_signature: sign(null, Buffer.from(challenge.message), c.a.keys.privateKey).toString(
        'base64url',
      ),
    };
    expect(
      (
        await post(path + '/keys/rotate', ownerToken, {
          ...proof,
          previous_signature: proof.signature,
        })
      ).statusCode,
    ).toBe(403);

    await sql`UPDATE platform_sessions SET created_at=now()-interval '6 minutes'`;
    expect((await post(path + '/keys/rotate', ownerToken, proof)).statusCode).toBe(403);
    await sql`UPDATE platform_sessions SET created_at=now()`;
    expect((await post(path + '/keys/rotate', ownerToken, proof)).statusCode).toBe(200);
    expect((await post(path + '/keys/rotate', ownerToken, proof)).statusCode).toBe(403);
    expect((await get(path, ownerToken)).json().keys).toHaveLength(2);
    expect((await authorize(c, randomUUID())).json().allowed).toBe(false);
  });
  it('requires agent key proof, prevents reuse and keeps the registry owner-private', async () => {
    const a = await agent();
    const assurance = { key_control: 'external_key_proof', paired_assistant: false };
    expect((await get('/agents/' + a.id, ownerToken)).json()).toMatchObject(assurance);
    expect((await get('/agents', ownerToken)).json().items).toMatchObject([assurance]);
    expect((await post('/agents', ownerToken, a.proof)).statusCode).toBe(403);
    expect((await get('/agents', strangerToken)).json().items).toEqual([]);
    expect((await post(`/agents/${a.id}/disable`, strangerToken, {})).statusCode).toBe(404);
    const c = (await post('/agents/challenge', ownerToken, a.input)).json();
    const bad = sign(
      null,
      Buffer.from(c.message),
      generateKeyPairSync('ed25519').privateKey,
    ).toString('base64url');
    expect(
      (await post('/agents', ownerToken, { challenge_id: c.challenge_id, signature: bad }))
        .statusCode,
    ).toBe(403);
    expect(
      (await post('/agents', strangerToken, { challenge_id: c.challenge_id, signature: bad }))
        .statusCode,
    ).toBe(403);
    const keys = generateKeyPairSync('ed25519');
    expect(
      (
        await post('/agents/challenge', ownerToken, {
          ...a.input,
          public_key: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
        })
      ).statusCode,
    ).toBe(400);
  });
  it('isolates organizers, requires actual owner consent, and cannot enlarge event permissions', async () => {
    const a = await agent(),
      e = await event();
    expect((await get('/events', other.api_key)).json().items).toEqual([]);
    expect((await post(`/events/${e.id}/close`, other.api_key, {})).statusCode).toBe(404);
    const input = {
      agent_id: a.id,
      event_id: e.id,
      role: 'Researcher',
      max_calls: 2,
      consent: true,
    };
    expect((await post('/connections', strangerToken, input)).statusCode).toBe(404);
    expect((await post('/connections', ownerToken, { ...input, consent: false })).statusCode).toBe(
      400,
    );
    expect(
      (await post('/connections', ownerToken, { ...input, role: 'Administrator' })).statusCode,
    ).toBe(403);
    expect((await post('/connections', ownerToken, { ...input, max_calls: 3 })).statusCode).toBe(
      403,
    );
    expect(
      (await post('/connections', ownerToken, { ...input, permissions: ['admin:write'] }))
        .statusCode,
    ).toBe(400);
    expect((await post('/connections', ownerToken, input)).statusCode).toBe(201);
    expect((await post('/connections', ownerToken, input)).statusCode).toBe(409);
  });
  it('protects the popup handoff with registered redirects, PKCE, organization binding and one-time exchange', async () => {
    const a = await agent(),
      e = await event(),
      verifier = randomBytes(32).toString('base64url');
    const input = {
      event_id: e.id,
      role: 'Researcher',
      redirect_uri: e.redirect_uri,
      state: randomBytes(32).toString('base64url'),
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    };
    expect((await post('/connect-sessions', other.api_key, input)).statusCode).toBe(404);
    expect(
      (
        await post('/connect-sessions', org.api_key, {
          ...input,
          redirect_uri: 'https://evil.example/callback',
        })
      ).statusCode,
    ).toBe(403);
    const s = (await post('/connect-sessions', org.api_key, input)).json();
    const consent = {
      event_id: e.id,
      agent_id: a.id,
      role: 'Researcher',
      max_calls: 1,
      consent: true,
      session_id: s.id,
    };
    const response = await post('/connections', ownerToken, consent);
    expect(response.statusCode, response.body).toBe(201);
    const redirect = new URL(response.json().redirect_to);
    expect(redirect.searchParams.get('state')).toBe(input.state);
    expect(redirect.searchParams.get('iss')).toBe('https://leash.example');
    expect((await post('/connections', ownerToken, consent)).statusCode).toBe(403);
    const exchange = {
      code: redirect.searchParams.get('code'),
      code_verifier: verifier,
      redirect_uri: e.redirect_uri,
    };
    expect((await post('/exchange', other.api_key, exchange)).statusCode).toBe(403);
    expect(
      (await post('/exchange', org.api_key, { ...exchange, code_verifier: 'x'.repeat(43) }))
        .statusCode,
    ).toBe(403);
    expect(
      (await post('/exchange', org.api_key, { ...exchange, redirect_uri: 'https://evil.example' }))
        .statusCode,
    ).toBe(403);
    const responses = await Promise.all([
      post('/exchange', org.api_key, exchange),
      post('/exchange', org.api_key, exchange),
    ]);
    expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 403]);
  });
  it('atomically enforces usage under concurrent requests and deduplicates retries', async () => {
    const c = await connected();
    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, i) => authorize(c, `operation-${i}`)),
    );
    for (const r of responses) expect(r.statusCode, r.body).toBe(200);
    expect(responses.filter((r) => r.json().allowed)).toHaveLength(2);
    expect(responses.filter((r) => r.json().reason === 'limit_reached')).toHaveLength(3);
    const first = responses.findIndex((r) => r.json().allowed);
    expect((await authorize(c, `operation-${first}`)).json()).toMatchObject({
      allowed: true,
      replay: true,
    });
    expect(
      (await authorize(c, `operation-${first}`, { action: 'submissions:write' })).statusCode,
    ).toBe(409);
    const view = (await get('/owner/connections', ownerToken)).json().items[0];
    expect(view.used_calls).toBe(2);
    expect((await get('/owner/activity', ownerToken)).json().items).toHaveLength(5);
    expect((await get('/owner/activity', strangerToken)).json().items).toEqual([]);
    expect((await get('/organization/activity', other.api_key)).json().items).toEqual([]);
  });
  it('distinguishes a revoked connection from a duplicate active invitation', async () => {
    const c = await connected();
    const input = {
      agent_id: c.a.id,
      event_id: c.e.id,
      role: 'Researcher',
      max_calls: 2,
      consent: true,
    };
    const connect = () => post('/connections', ownerToken, input);
    expect((await connect()).json().error.code).toBe('conflict');
    expect((await post('/owner/connections/' + c.id + '/revoke', ownerToken, {})).statusCode).toBe(
      200,
    );
    const refused = await connect();
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toMatchObject({
      code: 'connection_revoked',
      message: expect.stringContaining('new event'),
    });
    expect((await authorize(c, 'still-revoked')).json().reason).toBe('inactive');
  });
  it('reconnects an active grant without resetting usage or increasing consent', async () => {
    const c = await connected();
    await authorize(c, 'before-reconnect');
    const verifier = randomBytes(32).toString('base64url');
    const session = (
      await post('/connect-sessions', org.api_key, {
        event_id: c.e.id,
        role: 'Researcher',
        redirect_uri: c.e.redirect_uri,
        state: randomBytes(32).toString('base64url'),
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      })
    ).json();
    const input = {
      agent_id: c.a.id,
      event_id: c.e.id,
      role: 'Researcher',
      max_calls: 2,
      consent: true,
      session_id: session.id,
    };
    const responses = await Promise.all([
      post('/connections', ownerToken, input),
      authorize(c, 'during-reconnect'),
    ]);
    expect(responses[0]!.statusCode, responses[0]!.body).toBe(201);
    expect(responses[1]!.statusCode, responses[1]!.body).toBe(200);
    expect(responses[0]!.json().connection_id).toBe(c.id);
    const rows = (await get('/owner/connections', ownerToken)).json().items;
    expect(rows).toHaveLength(1);
    expect(rows[0].used_calls).toBe(2);
    const code = new URL(responses[0]!.json().redirect_to).searchParams.get('code');
    const exchanged = await post('/exchange', org.api_key, {
      code,
      code_verifier: verifier,
      redirect_uri: c.e.redirect_uri,
    });
    expect(exchanged.statusCode, exchanged.body).toBe(200);
    expect(
      (
        await authorize({ id: c.id, token: exchanged.json().access_token }, 'after-reconnect')
      ).json().reason,
    ).toBe('limit_reached');
  });
  it('checks token audience, exact resource and permissions before reserving usage', async () => {
    const c = await connected();
    expect(
      (await authorize(c, 'permission-denied', { action: 'admin:write' })).json(),
    ).toMatchObject({ allowed: false, reason: 'permission_denied' });
    expect(
      (await authorize(c, 'resource-denied', { resource: 'event:other' })).json(),
    ).toMatchObject({ allowed: false, reason: 'resource_denied' });
    expect(
      (await authorize(c, 'bad-token', { access_token: randomBytes(32).toString('base64url') }))
        .statusCode,
    ).toBe(403);
    expect(
      (
        await post(
          '/authorize',
          other.api_key,
          {
            connection_id: c.id,
            access_token: c.token,
            action: 'tasks:read',
            resource: 'event:repo-research',
          },
          'other-org',
        )
      ).statusCode,
    ).toBe(404);
    expect((await get('/owner/connections', ownerToken)).json().items[0].used_calls).toBe(0);
  });
  it('distinguishes same-name workspaces and revokes only the selected agent grant', async () => {
    await sql`UPDATE organizations SET name='Hackathon organizer' WHERE id=${other.organization_id}`;
    const east = await connected();
    const west = await connected(ownerToken, other, east.a);
    const list = async () => (await get('/owner/connections', ownerToken)).json().items;
    const expected = (id: string, organization_id: string, active: boolean) =>
      expect.objectContaining({
        id,
        organization_id,
        organization_name: 'Hackathon organizer',
        agent_id: east.a.id,
        active,
      });
    expect(await list()).toEqual(
      expect.arrayContaining([
        expected(east.id, org.organization_id, true),
        expected(west.id, other.organization_id, true),
      ]),
    );
    expect((await get('/organization/connections', other.api_key)).json().items).toEqual([
      expected(west.id, other.organization_id, true),
    ]);
    const path = '/owner/connections/' + east.id + '/revoke';
    expect((await post(path, strangerToken, {})).statusCode).toBe(404);
    expect((await post(path, ownerToken, {})).statusCode).toBe(200);
    expect((await authorize(east, randomUUID())).json().allowed).toBe(false);
    expect((await authorize(west, randomUUID(), {}, other)).json().allowed).toBe(true);
    expect(await list()).toEqual(
      expect.arrayContaining([
        expected(east.id, org.organization_id, false),
        expected(west.id, other.organization_id, true),
      ]),
    );
  });

  it('lets only the owner reduce limits and rejects future work after either party revokes', async () => {
    const c = await connected();
    expect(
      (await post(`/owner/connections/${c.id}/limit`, strangerToken, { max_calls: 1 })).statusCode,
    ).toBe(409);
    expect(
      (await post(`/owner/connections/${c.id}/limit`, ownerToken, { max_calls: 3 })).statusCode,
    ).toBe(409);
    expect(
      (await post(`/owner/connections/${c.id}/limit`, ownerToken, { max_calls: 1 })).statusCode,
    ).toBe(200);
    expect((await authorize(c, 'first-call')).json().allowed).toBe(true);
    expect((await authorize(c, 'second-call')).json().reason).toBe('limit_reached');
    expect(
      (await post(`/organization/connections/${c.id}/revoke`, other.api_key, {})).statusCode,
    ).toBe(404);
    expect((await post(`/owner/connections/${c.id}/revoke`, ownerToken, {})).statusCode).toBe(200);
    expect((await authorize(c, 'first-call')).json()).toMatchObject({
      allowed: false,
      reason: 'inactive',
      replay: true,
    });
    expect((await authorize(c, 'after-revoke')).json().allowed).toBe(false);
    expect((await post(`/owner/connections/${c.id}/token`, ownerToken, {})).statusCode).toBe(404);
    const next = await connected();
    expect(
      (await post(`/organization/connections/${next.id}/revoke`, org.api_key, {})).statusCode,
    ).toBe(200);
    expect((await authorize(next, 'org-revoked')).json().allowed).toBe(false);
  });
  it.each(['event', 'agent', 'expiry', 'organization'])(
    'fails closed after %s is disabled or expires',
    async (kind) => {
      const c = await connected();
      if (kind === 'event') await post(`/events/${c.e.id}/close`, org.api_key, {});
      if (kind === 'agent') await post(`/agents/${c.a.id}/disable`, ownerToken, {});
      if (kind === 'expiry')
        await sql`UPDATE platform_connections SET expires_at=now()-interval '1 second' WHERE id=${c.id}`;
      if (kind === 'organization')
        await sql`UPDATE organizations SET disabled=true WHERE id=${org.organization_id}`;
      const r = await authorize(c, 'inactive-check');
      if (kind === 'organization') expect(r.statusCode).toBe(401);
      else expect(r.json()).toMatchObject({ allowed: false, reason: 'inactive' });
      expect((await get('/owner/connections', ownerToken)).json().items[0].active).toBe(false);
    },
  );
  it('rate-limits decisions per connection without spending the organization bucket', async () => {
    const busy = await connected(),
      quiet = await connected();
    const orgBucket = async () =>
      (
        await sql<
          { count: number }[]
        >`SELECT count FROM rate_buckets WHERE subject=${'org:' + org.organization_id}`
      )[0]?.count ?? 0;
    const before = await orgBucket();
    await sql`INSERT INTO rate_buckets(subject, window_start, count)
      VALUES (${`authorize:${org.organization_id}:${busy.id}`}, date_trunc('minute', now()), 60)
      ON CONFLICT(subject) DO UPDATE SET window_start=EXCLUDED.window_start, count=EXCLUDED.count`;
    expect((await authorize(busy, 'over-budget')).statusCode).toBe(429);
    const other = await authorize(quiet, 'still-served');
    expect(other.statusCode, other.body).toBe(200);
    expect(other.json().allowed).toBe(true);
    expect(await orgBucket()).toBe(before);
  });
  it('exchanges the organization key for a session that only works on dashboard routes', async () => {
    const session = await post('/organization/session', org.api_key, {});
    expect(session.statusCode, session.body).toBe(200);
    const token = session.json().token as string;
    expect(session.json().organization_id).toBe(org.organization_id);
    await event();
    expect((await get('/events', token)).json().items).toHaveLength(1);
    expect((await get('/organization/connections', token)).statusCode).toBe(200);
    const requests = (credential: string) =>
      app.inject({
        method: 'GET',
        url: '/v1/agent-requests?limit=1',
        headers: headers(credential),
      });
    expect((await requests(token)).statusCode).toBe(200);
    expect((await requests(ownerToken)).statusCode).toBe(401);
    // An organization session is not an owner session, and does not replace the key for integrations.
    expect((await get('/agents', token)).statusCode).toBe(401);
    expect((await post('/tokens/revoke', token, { access_token: 'x'.repeat(43) })).statusCode).toBe(
      401,
    );
    expect((await post('/organization/session', ownerToken, {})).statusCode).toBe(401);
    await sql`UPDATE organizations SET disabled=true WHERE id=${org.organization_id}`;
    expect((await get('/events', token)).statusCode).toBe(401);
    await sql`UPDATE organizations SET disabled=false WHERE id=${org.organization_id}`;
    await post('/organization/logout', token, {});
    expect((await get('/events', token)).statusCode).toBe(401);
    expect((await requests(token)).statusCode).toBe(401);
  });
  it('revokes a single connection token only for its own organization', async () => {
    const c = await connected();
    const spare = (await post(`/owner/connections/${c.id}/token`, ownerToken, {})).json()
      .access_token as string;
    expect(
      (await post('/tokens/revoke', other.api_key, { access_token: c.token })).statusCode,
    ).toBe(200);
    expect((await authorize(c, 'still-valid')).json().allowed).toBe(true);
    expect((await post('/tokens/revoke', org.api_key, { access_token: c.token })).statusCode).toBe(
      200,
    );
    expect((await authorize(c, 'after-revoke')).statusCode).toBe(403);
    // Other tokens and the connection itself are untouched.
    expect((await authorize({ id: c.id, token: spare }, 'spare-token')).json().allowed).toBe(true);
    expect((await post('/tokens/revoke', org.api_key, { access_token: c.token })).statusCode).toBe(
      200,
    );
  });
  it('bounds the role name on connection sessions', async () => {
    const e = await event();
    const response = await post('/connect-sessions', org.api_key, {
      event_id: e.id,
      role: 'R'.repeat(121),
      redirect_uri: e.redirect_uri,
      state: randomBytes(32).toString('base64url'),
      code_challenge: createHash('sha256').update('v').digest('base64url'),
      code_challenge_method: 'S256',
    });
    expect(response.statusCode).toBe(400);
  });
  it('prunes idle installation budgets without losing concurrent reservations or late backoff', async () => {
    await sql`INSERT INTO platform_github_budgets(installation_id,window_start,requests,blocked_until) VALUES
      ('101',now()-interval '20 days',60,null),
      ('102',now()-interval '19 days',60,now()+interval '1 hour'),
      ('103',now()-interval '18 days',60,now()-interval '1 hour'),
      ('104',now()-interval '17 days',60,null),
      ('105',now(),60,null)`;
    await sql.begin(async (tx) => {
      await tx`UPDATE platform_github_budgets SET window_start=now(),requests=1 WHERE installation_id='101'`;
      await sql.begin(async (maintenance) => {
        await maintenance`SET LOCAL lock_timeout='250ms'`;
        await pruneExpired(maintenance, 1);
      });
    });
    const ids = async () =>
      (await sql`SELECT installation_id FROM platform_github_budgets ORDER BY installation_id`).map(
        (row) => row.installation_id,
      );
    expect(await ids()).toEqual(['101', '102', '104', '105']);
    await pruneExpired(sql, 1);
    await pruneExpired(sql, 1);
    expect(await ids()).toEqual(['101', '102', '105']);
    const late = installationBudget(sql, '103');
    await late.defer(60000);
    await late.defer(1000);
    expect(await late.reserve()).toBeGreaterThan(30000);
    expect(await installationBudget(sql, '102').reserve()).toBeGreaterThan(0);
    expect(await installationBudget(sql, '105').reserve()).toBeGreaterThan(0);
  });
  it('skips a locked stale rate bucket and preserves its concurrently refreshed count', async () => {
    await sql`INSERT INTO rate_buckets(subject,window_start,count) VALUES ('locked:stale',now()-interval '1 hour',1)`;
    await sql`INSERT INTO rate_buckets(subject,window_start,count) VALUES ('another:stale',now()-interval '30 minutes',2)`;
    await sql.begin(async (tx) => {
      await tx`UPDATE rate_buckets SET window_start=date_trunc('minute',now()),count=7 WHERE subject='locked:stale'`;
      await sql.begin(async (maintenance) => {
        await maintenance`SET LOCAL lock_timeout='250ms'`;
        await pruneExpired(maintenance, 1);
      });
    });
    expect(await sql`SELECT count FROM rate_buckets WHERE subject='another:stale'`).toEqual([]);
    expect(await sql`SELECT count FROM rate_buckets WHERE subject='locked:stale'`).toEqual([
      { count: 7 },
    ]);
  });
  it('prunes unlocked expired tokens while another token is locked', async () => {
    const grant = await connected();
    await sql`INSERT INTO platform_tokens(token_hash,connection_id,expires_at) VALUES
      ('locked',${grant.id},now()-interval '3 hours'),
      ('available',${grant.id},now()-interval '2 hours')`;
    await sql.begin(async (tx) => {
      await tx`SELECT token_hash FROM platform_tokens WHERE token_hash='locked' FOR SHARE`;
      await sql.begin(async (maintenance) => {
        await maintenance`SET LOCAL lock_timeout='250ms'`;
        await pruneExpired(maintenance, 2);
      });
      expect(await tx`SELECT token_hash FROM platform_tokens WHERE expires_at<now()`).toEqual([
        { token_hash: 'locked' },
      ]);
    });
    await pruneExpired(sql, 1);
    expect(await sql`SELECT token_hash FROM platform_tokens`).toEqual([
      { token_hash: createHash('sha256').update(grant.token).digest('hex') },
    ]);
  });
  it('prunes expired one-time credentials and old rate windows but keeps live ones', async () => {
    const c = await connected();
    const live = await login();
    await post('/auth/challenge', '', { address: operator.address });
    await sql`UPDATE platform_challenges SET expires_at=now()-interval '2 hours'`;
    await sql`UPDATE platform_sessions SET expires_at=now()-interval '2 hours' WHERE token_hash <> ${createHash('sha256').update(live).digest('hex')}`;
    await sql`UPDATE platform_tokens SET expires_at=now()-interval '2 hours'`;
    await sql`INSERT INTO rate_buckets(subject, window_start, count) VALUES ('login:stale', now()-interval '1 hour', 1)`;
    expect(await pruneExpired(sql)).toBeGreaterThan(0);
    expect((await sql`SELECT count(*)::int AS n FROM platform_challenges`)[0]!.n).toBe(0);
    expect((await sql`SELECT count(*)::int AS n FROM platform_tokens`)[0]!.n).toBe(0);
    expect((await sql`SELECT 1 FROM rate_buckets WHERE subject='login:stale'`).length).toBe(0);
    expect((await get('/me', live)).statusCode).toBe(200);
    expect((await get('/me', ownerToken)).statusCode).toBe(401);
    // Connections and their history are not credentials and stay.
    expect((await get('/owner/connections', live)).json().items[0].id).toBe(c.id);
  });
});
