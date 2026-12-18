import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  connectDatabase,
  createOrganization,
  migrate,
  sha256,
  type Database,
} from '../src/database.js';
import { runPlatformJobOnce } from '../src/platform-worker.js';
import type { PlatformRuntime } from '../src/services/platform-runtime.js';
import type { CheckOutcome } from '@leash/shared';

const url = process.env.TEST_DATABASE_URL;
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
  ) {
    const agent = existingAgent
      ? { id: existingAgent }
      : (
          await post('/agents/managed', ownerToken, { name: 'Research agent' }, randomUUID())
        ).json();
    expect(agent.id).toBeDefined();
    const event = (
      await post('/events', org.api_key, {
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
  const enqueue = (c: { id: string; token: string }, key = randomUUID()) =>
    post('/jobs', org.api_key, { connection_id: c.id, access_token: c.token }, key);
  beforeAll(async () => {
    admin = connectDatabase(url!);
    await admin`CREATE SCHEMA ${admin(schema)}`;
    sql = connectDatabase(url!, schema);
    await migrate(sql);
  });
  beforeEach(async () => {
    await app?.close();
    await sql`TRUNCATE organizations,platform_agents,platform_sessions,rate_buckets CASCADE`;
    org = await createOrganization(sql, 'Organizer');
    other = await createOrganization(sql, 'Other');
    ownerToken = randomBytes(32).toString('base64url');
    strangerToken = randomBytes(32).toString('base64url');
    for (const [token, subject] of [
      [ownerToken, owner],
      [strangerToken, stranger],
    ] as const)
      await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES (${sha256(token)},${subject},now()+interval '1 hour')`;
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
  afterAll(async () => {
    await app?.close();
    await sql?.end();
    await admin`DROP SCHEMA IF EXISTS ${admin(schema)} CASCADE`;
    await admin?.end();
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
  });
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
  it('creates one owned organization, isolates sessions and supports credential recovery', async () => {
    const responses = await Promise.all([
      post('/organizations', ownerToken, { name: 'New org' }),
      post('/organizations', ownerToken, { name: 'Other org' }),
    ]);
    expect(responses.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    const created = responses.find((r) => r.statusCode === 201)!.json();
    expect((await get('/organizations', strangerToken)).json().items).toEqual([]);
    expect(
      (await post(`/organizations/${created.organization_id}/session`, strangerToken)).statusCode,
    ).toBe(404);
    const session = (
      await post(`/organizations/${created.organization_id}/session`, ownerToken)
    ).json();
    expect((await get('/events', session.token)).statusCode).toBe(200);
    const rotated = (
      await post(`/organizations/${created.organization_id}/key`, ownerToken)
    ).json();
    expect(rotated.api_key).not.toBe(created.api_key);
    expect((await get('/events', created.api_key)).statusCode).toBe(401);
    expect((await get('/events', session.token)).statusCode).toBe(401);
    expect((await get('/events', rotated.api_key)).statusCode).toBe(200);
    expect(
      (await post(`/organizations/${created.organization_id}/key`, strangerToken)).statusCode,
    ).toBe(404);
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
