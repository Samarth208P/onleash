import { independentReceiver } from './independent-receiver.js';
import { restoreFixture } from './restore-fixture.js';
import {
  approvedForObservation,
  issueApproval,
  acceptApproval,
  requireApproval,
} from '../src/services/approvals.js';
import { approvalTypedData } from '@leash/identity';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { createResultSigner, verifyEnvelope, verifyResult } from '@leash/identity';
import type { DeliveryPayload, ResultPayload, CheckOutcome, CheckName } from '@leash/shared';
import { runtimeMetricsSchema } from '@leash/shared';
import { createRuntimeAdapters } from '../src/services/runtime.js';
import { sqlParticipantStore } from '../src/participant-store.js';
import { createAdapters } from '../src/integrations.js';
import { buildApp } from '../src/app.js';
import { retentionCommand } from '../src/retention-command.js';
import {
  connectDatabase,
  createOrganization,
  migrate,
  pruneExpired,
  jsonValue,
  type Database,
} from '../src/database.js';
import { claimRun, processRun, runOnce } from '../src/worker.js';
import { deliverOnce } from '../src/outbox.js';
import type { Adapters } from '../src/adapters.js';
import { postgresTransactionJournal } from '../src/transaction-journal.js';
import type { JournalEntry } from '@leash/identity';

const databaseUrl = process.env.TEST_DATABASE_URL;
const schema = `test_${randomUUID().replaceAll('-', '')}`;
const signingKey = generateKeyPairSync('ed25519')
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString();
const signer = createResultSigner(signingKey);
const success = (name: CheckName): CheckOutcome => ({
  result: name === 'runtime' ? 'reachable' : name === 'sample_task' ? 'passed' : 'verified',
  method: 'test_double',
  observed_at: new Date().toISOString(),
  evidence: [{ kind: 'test', ref: randomUUID() }],
});

describe.skipIf(!databaseUrl)('PostgreSQL onboarding integration', () => {
  let sql: Database;
  let admin: Database;
  let app: ReturnType<typeof buildApp>;
  let org: Awaited<ReturnType<typeof createOrganization>>;
  let other: Awaited<ReturnType<typeof createOrganization>>;
  let adapters: Adapters;
  beforeAll(async () => {
    admin = connectDatabase(databaseUrl!);
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    sql = connectDatabase(databaseUrl!, schema);
    await migrate(sql);
    await migrate(sql); // safe replay
  });
  beforeEach(async () => {
    if (app) await app.close();
    await sql`TRUNCATE organizations, agent_requests, agents, check_runs, check_outcomes, participant_checks, steps, challenges, outbox, rate_buckets CASCADE`;
    org = await createOrganization(sql, 'Organization A');
    other = await createOrganization(sql, 'Organization B');
    adapters = {
      provisionAgent: vi.fn(async ({ requestId }) => ({
        id: requestId,
        mode: 'provisioned' as const,
        endpoint: 'https://agent.example',
        wallets: [],
      })),
      verifyConsent: vi.fn(async () => success('operator_consent')),
      check: vi.fn(async ({ name }) => success(name)),
    };
    app = buildApp({
      sql,
      signingKey,
      setupSecret: 's'.repeat(48),
      publicUrl: 'https://leash.example',
      adapters,
    });
  });
  afterAll(async () => {
    if (app) await app.close();
    if (sql) await sql.end();
    if (admin) {
      await admin.unsafe(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  });
  it('correlates safe operation logs without recording client or provider content', async ({
    onTestFinished,
  }) => {
    onTestFinished(() => {
      vi.restoreAllMocks();
    });
    const info = vi.spyOn(app.log, 'info');
    const errors = vi.spyOn(app.log, 'error');
    app.post('/fixture/:secret', async () => {
      throw new Error('CANARY_provider');
    });
    const ok = await app.inject({ method: 'GET', url: '/health' });
    const missing = await app.inject({ method: 'GET', url: '/CANARY_missing?secret=CANARY_query' });
    const failure = await app.inject({
      method: 'POST',
      url: '/fixture/CANARY_path?code=CANARY_code',
      headers: {
        authorization: 'Bearer CANARY_auth',
        'request-id': 'CANARY_id',
        'x-request-id': 'CANARY_id',
      },
      payload: { secret: 'CANARY_body' },
    });
    expect(ok.statusCode).toBe(200);
    expect(missing.statusCode).toBe(404);
    expect(failure.statusCode).toBe(500);
    const id = failure.headers['x-request-id'];
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(failure.json().request_id).toBe(id);
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'GET /health',
        outcome: 'success',
        requestId: ok.headers['x-request-id'],
      }),
      'Request completed',
    );
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'unmatched', outcome: 'rejected' }),
      'Request completed',
    );
    expect(errors).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'POST /fixture/:secret',
        outcome: 'error',
        requestId: id,
        statusCode: 500,
        latencyMs: expect.any(Number),
      }),
      'Request completed',
    );
    expect(
      JSON.stringify([info.mock.calls, errors.mock.calls, missing.body, failure.body]),
    ).not.toContain('CANARY');
  });

  const headers = () => ({
    authorization: `Bearer ${org.api_key}`,
    'idempotency-key': randomUUID(),
  });
  const input = (checks: CheckName[] = ['operator_consent', 'runtime']) => ({
    reference: 'hackathon-agent',
    action: 'provision',
    checks,
    resource_scope: { repo: 'example/public-demo', permissions: ['contents:read'] },
    deadline: new Date(Date.now() + 86400_000).toISOString(),
  });
  async function create(checks?: CheckName[], extra = {}) {
    const response = await app.inject({
      method: 'POST',
      url: '/v1/agent-requests',
      headers: headers(),
      payload: { ...input(checks), ...extra },
    });
    expect(response.statusCode, response.body).toBe(201);
    return response.json<{ request_id: string; setup_url: string }>();
  }
  async function consent(
    created: { setup_url: string },
    operator?: ReturnType<typeof privateKeyToAccount>,
  ) {
    const path = new URL(created.setup_url).pathname;
    const details = await app.inject({ method: 'GET', url: path });
    return app.inject({
      method: 'POST',
      url: `${path}/consent`,
      payload: {
        statement: details.json().consent_statement,
        signature: operator
          ? await operator.signMessage({ message: details.json().consent_statement })
          : 'test-only-consent',
        operator: operator?.address ?? '0x000000000000000000000000000000000000dEaD',
      },
    });
  }
  async function detail(id: string) {
    return (
      await app.inject({ method: 'GET', url: `/v1/agent-requests/${id}`, headers: headers() })
    ).json();
  }

  it('serves signable separate plans derived from the authenticated request and rejects scope changes', async () => {
    const operator = privateKeyToAccount(generatePrivateKey());
    const address = () => privateKeyToAccount(generatePrivateKey()).address;
    const governed_account = {
      chain_id: 11155111,
      address: address(),
      operator: operator.address,
      executor: address(),
      recovery: address(),
      broadcaster: address(),
    };
    const chainConfig = {
      LEASH_ENS_ISSUER_ADDRESS: address(),
      LEASH_ENS_WRITER_ADDRESS: address(),
      LEASH_RECEIPT_ADDRESS: address(),
      LEASH_RECEIPT_ORGANIZER: address(),
    };
    await app.close();
    app = buildApp({
      sql,
      signingKey,
      adapters,
      setupSecret: 's'.repeat(48),
      publicUrl: 'https://leash.example',
      chainConfig,
    });
    const created = await create(
      ['operator_consent', 'ens_binding', 'account_policy', 'agent_control'],
      {
        action: 'connect_existing',
        existing_agent: {
          mode: 'connected',
          id: 'agent',
          signing_key: generateKeyPairSync('ed25519')
            .publicKey.export({ type: 'spki', format: 'pem' })
            .toString(),
          endpoint: 'https://agent.example',
          wallets: [],
          governed_account,
        },
      },
    );
    const path = new URL(created.setup_url).pathname + '/approvals/';
    const post = (purpose: string, action: string, payload = {}) =>
      app.inject({ method: 'POST', url: path + purpose + '/' + action, payload });
    expect((await post('publication', 'preview')).statusCode).toBe(409);
    adapters.verifyConsent = createAdapters({}, { sql }).verifyConsent!;
    await consent(created, operator);
    expect((await post('publication', 'preview', { intentDigest: '0x01' })).statusCode).toBe(400);
    const original = { ...chainConfig };
    for (const collision of [
      { LEASH_ENS_WRITER_ADDRESS: original.LEASH_ENS_ISSUER_ADDRESS.toLowerCase() },
      { LEASH_RECEIPT_ORGANIZER: governed_account.recovery },
      { LEASH_RECEIPT_ADDRESS: governed_account.address },
      { LEASH_ENS_ISSUER_ADDRESS: operator.address },
    ]) {
      Object.assign(chainConfig, collision);
      for (const purpose of ['publication', 'account_policy'])
        expect((await post(purpose, 'preview')).statusCode).toBe(409);
      Object.assign(chainConfig, original);
    }
    const issued = await post('publication', 'preview');
    expect(issued.statusCode, issued.body).toBe(200);
    const publish = issued.json();
    expect(publish.preview.metadata.name).toMatch(/^proof-[a-f0-9]{32}\.onleash\.eth$/);
    expect(publish.preview.metadata.services).toEqual([
      { name: 'ENS', endpoint: publish.preview.metadata.name },
    ]);
    for (const privateValue of [
      'https://agent.example',
      created.request_id,
      created.request_id.replaceAll('-', ''),
      governed_account.executor,
      governed_account.recovery,
    ])
      expect(JSON.stringify(publish.preview.metadata)).not.toContain(privateValue);
    expect((await post('publication', 'preview')).json().preview).toEqual(publish.preview);
    expect(publish.typed_data.message.requestId).toBe(created.request_id);
    expect(publish.accepted).toBe(false);
    const policy = (await post('account_policy', 'preview')).json();
    expect(policy.preview.receipt).toBe(chainConfig.LEASH_RECEIPT_ADDRESS);
    expect(policy.typed_data.primaryType).toBe('AccountPolicyApproval');
    const signature = await operator.signTypedData(publish.typed_data);
    expect((await post('account_policy', 'accept', { signature })).statusCode).toBe(409);
    expect((await post('publication', 'accept', { signature })).json()).toEqual({ accepted: true });
    expect((await post('publication', 'preview')).json().accepted).toBe(true);
    expect((await post('publication', 'accept', { signature })).statusCode).toBe(409);
    chainConfig.LEASH_RECEIPT_ADDRESS = address();
    const oldSignature = await operator.signTypedData(policy.typed_data);
    expect((await post('account_policy', 'accept', { signature: oldSignature })).statusCode).toBe(
      409,
    );
  });
  it('withdraws only for the original signer and retires previous results and queued deliveries', async () => {
    const operator = privateKeyToAccount(generatePrivateKey());
    adapters.verifyConsent = createAdapters({}, { sql }).verifyConsent!;
    const created = await create(['operator_consent', 'runtime'], {
      webhook_url: 'https://example.org/hooks',
    });
    await consent(created, operator);
    await runOnce(sql, adapters, signer);
    expect((await detail(created.request_id)).signed_result).toBeTruthy();
    const path = new URL(created.setup_url).pathname;
    const statement = (await app.inject({ method: 'GET', url: path })).json().revocation_statement;
    const revoke = (signature: string) =>
      app.inject({ method: 'POST', url: path + '/revoke', payload: { statement, signature } });
    expect(
      (
        await revoke(
          await privateKeyToAccount(generatePrivateKey()).signMessage({ message: statement }),
        )
      ).statusCode,
    ).toBe(403);
    await sql`UPDATE agent_requests SET setup_expires_at=now() WHERE id=${created.request_id}`;
    expect((await app.inject({ method: 'GET', url: path })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: path + '/revoke' })).json()).toEqual({
      revocation_statement: statement,
    });
    const signature = await operator.signMessage({ message: statement });
    expect((await revoke(signature)).json()).toEqual({ revoked: true });
    expect((await revoke(signature)).json()).toEqual({ revoked: true });
    expect(await detail(created.request_id)).toMatchObject({
      state: 'action_required',
      signed_result: null,
      checks: { operator_consent: { result: 'failed' } },
    });
    const send = vi.fn();
    expect(await deliverOnce(sql, send)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    await sql`UPDATE agent_requests SET setup_expires_at=deadline WHERE id=${created.request_id}`;
    expect((await consent(created, operator)).statusCode).toBe(409);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/agent-requests/${created.request_id}/refresh`,
          headers: headers(),
          payload: { checks: ['runtime'] },
        })
      ).statusCode,
    ).toBe(409);
  });
  it.each(['provision', 'runtime'] as const)(
    'withdraws during slow %s and fences stale completion',
    async (phase) => {
      const operator = privateKeyToAccount(generatePrivateKey());
      adapters.verifyConsent = createAdapters({}, { sql }).verifyConsent!;
      let release!: () => void, entered!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const paused = new Promise<void>((resolve) => {
        release = resolve;
      });
      const provision = adapters.provisionAgent!,
        check = adapters.check!;
      if (phase === 'provision')
        adapters.provisionAgent = async (context) => {
          entered();
          await paused;
          return provision(context);
        };
      else
        adapters.check = async (context) => {
          if (context.name === 'runtime') {
            entered();
            await paused;
          }
          return check(context);
        };
      const created = await create(['operator_consent', 'runtime'], {
        webhook_url: 'https://example.org/hook',
      });
      await consent(created, operator);
      const path = new URL(created.setup_url).pathname;
      const statement = (await app.inject({ method: 'GET', url: path + '/revoke' })).json()
        .revocation_statement;
      const pending = runOnce(sql, adapters, signer);
      try {
        await started;
        expect(
          (
            await app.inject({
              method: 'POST',
              url: path + '/revoke',
              payload: {
                statement,
                signature: await operator.signMessage({ message: statement }),
              },
            })
          ).json(),
        ).toEqual({ revoked: true });
      } finally {
        release();
      }
      await expect(pending).rejects.toThrow('Worker lease lost');
      expect(await detail(created.request_id)).toMatchObject({
        state: 'action_required',
        signed_result: null,
        checks: { operator_consent: { result: 'failed' } },
      });
      expect(await sql`SELECT 1 FROM outbox WHERE request_id=${created.request_id}`).toHaveLength(
        0,
      );
      expect(
        await sql`SELECT 1 FROM check_outcomes co JOIN check_runs cr ON cr.id=co.run_id WHERE cr.request_id=${created.request_id} AND co.name='runtime'`,
      ).toHaveLength(0);
      if (phase === 'provision')
        expect(await sql`SELECT 1 FROM agents WHERE request_id=${created.request_id}`).toHaveLength(
          0,
        );
    },
  );
  it('does not start a research job when consent is withdrawn during the GitHub check', async () => {
    const operator = privateKeyToAccount(generatePrivateKey());
    adapters.verifyConsent = createAdapters({}, { sql }).verifyConsent!;
    const created = await create(['operator_consent', 'github_access', 'sample_task']);
    await consent(created, operator);
    const store = sqlParticipantStore(sql),
      row = (await store.getRequest(created.request_id))!;
    await store.saveInstallation({
      requestId: row.id,
      installationId: 111,
      githubUserId: 22,
      githubLogin: 'developer',
      repo: row.input.resource_scope.repo,
      permissions: { contents: 'read', metadata: 'read' },
      repositorySelection: 'selected',
      verifiedAt: new Date(),
    });
    const runtime = createRuntimeAdapters(
      { LEASH_RUNTIME_URL: 'https://agents.example', LEASH_RUNTIME_SECRET: 's'.repeat(48) },
      sql,
      {
        getInstallation: async () => ({
          id: 111,
          suspended_at: null,
          permissions: { metadata: 'read', contents: 'read' },
          repository_selection: 'selected',
          account: { login: 'example' },
        }),
        createRepoToken: async () => ({
          token: 'disposable',
          expires_at: new Date(Date.now() + 60000).toISOString(),
        }),
        readRepo: async () => {
          await sql`UPDATE consent_records SET revoked_at=now()+interval '5 seconds' WHERE request_id=${row.id}`;
        },
      },
    );
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(Error('unexpected runtime request'));
    try {
      await expect(
        runtime.check!({
          requestId: row.id,
          organizationId: row.organization_id,
          operationId: 'check',
          input: row.input,
          signal: new AbortController().signal,
          name: 'sample_task',
          agent: {
            id: row.id,
            mode: 'provisioned',
            endpoint: 'https://agents.example/agents/' + row.id,
            signing_key: 'not-used',
            wallets: [],
          },
        }),
      ).rejects.toThrow('Current request-bound consent required');
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });
  it('replays refresh keys across the storage upgrade without retaining new caller keys', async () => {
    adapters.verifyConsent = createAdapters({}, { sql }).verifyConsent!;
    const created = await create(['operator_consent', 'runtime']);
    await consent(created, privateKeyToAccount(generatePrivateKey()));
    await runOnce(sql, adapters, signer);
    const auth = headers();
    const refresh = (checks = ['runtime']) =>
      app.inject({
        method: 'POST',
        url: `/v1/agent-requests/${created.request_id}/refresh`,
        headers: auth,
        payload: { checks },
      });
    const [first, retry] = await Promise.all([refresh(), refresh()]);
    expect([first.statusCode, retry.statusCode]).toEqual([202, 202]);
    const run = first.json<{ run_id: string }>().run_id;
    expect(retry.json().run_id).toBe(run);
    expect((await refresh(['operator_consent'])).statusCode).toBe(409);
    const [stored] = await sql`SELECT idempotency_key FROM check_runs WHERE id=${run}`;
    expect(stored?.idempotency_key).toMatch(/^refresh-digest:[a-f0-9]{64}$/);
    expect(stored?.idempotency_key).not.toContain(auth['idempotency-key']);

    // Simulate an existing run recorded by a pre-upgrade writer.
    await sql`UPDATE check_runs SET idempotency_key=${'refresh:' + auth['idempotency-key']} WHERE id=${run}`;
    expect((await refresh()).json().run_id).toBe(run);
    expect((await refresh(['operator_consent'])).statusCode).toBe(409);
  });
  it('discloses only whether a matching signed result is current and consent remains active', async () => {
    const operator = privateKeyToAccount(generatePrivateKey());
    adapters.verifyConsent = createAdapters({}, { sql }).verifyConsent!;
    const created = await create(['operator_consent', 'runtime']);
    await consent(created, operator);
    await runOnce(sql, adapters, signer);
    const first = await detail(created.request_id);
    const status = async (run_id: string, signature: string) => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/result-status',
        payload: { request_id: created.request_id, run_id, signature },
      });
      expect(response.headers['cache-control']).toBe('no-store');
      return response.json();
    };
    expect(await status(first.latest_run_id, first.signed_result.signature)).toEqual({
      current: true,
    });
    expect(await status(first.latest_run_id, 'A'.repeat(86))).toEqual({ current: false });
    expect(await status(randomUUID(), first.signed_result.signature)).toEqual({ current: false });
    const expired = signer.sign({
      ...verifyEnvelope<ResultPayload>(first.signed_result, signer.jwks),
      expires_at: new Date(Date.now() - 1).toISOString(),
    });
    await sql`UPDATE check_runs SET result=${sql.json(jsonValue(expired))} WHERE id=${first.latest_run_id}`;
    expect(await status(first.latest_run_id, expired.signature)).toEqual({ current: false });
    const refresh = await app.inject({
      method: 'POST',
      url: `/v1/agent-requests/${created.request_id}/refresh`,
      headers: headers(),
      payload: { checks: ['runtime'] },
    });
    expect(refresh.statusCode).toBe(202);
    await runOnce(sql, adapters, signer);
    const latest = await detail(created.request_id);
    expect(await status(latest.latest_run_id, latest.signed_result.signature)).toEqual({
      current: true,
    });
    expect(await status(first.latest_run_id, first.signed_result.signature)).toEqual({
      current: false,
    });
    await sql`UPDATE consent_records SET revoked_at=now() WHERE request_id=${created.request_id}`;
    expect(await status(latest.latest_run_id, latest.signed_result.signature)).toEqual({
      current: false,
    });
  });
  it('requires current separate operator approval and consumes concurrent submissions once', async () => {
    const created = await create(['operator_consent', 'ens_binding', 'account_policy']);
    const operator = privateKeyToAccount(generatePrivateKey());
    const scope = {
      purpose: 'publication' as const,
      audience: 'https://leash.example',
      requestId: created.request_id,
      organizationId: org.organization_id,
      operator: operator.address,
      intentDigest: `0x${'ab'.repeat(32)}` as const,
    };
    await expect(issueApproval(sql, scope)).rejects.toThrow('unavailable');
    // The request-scoped consent adapter must identify this same operator.
    adapters.verifyConsent = createAdapters({}, { sql }).verifyConsent!;
    await consent(created, operator);
    await expect(
      issueApproval(sql, { ...scope, operator: privateKeyToAccount(generatePrivateKey()).address }),
    ).rejects.toThrow('unavailable');
    const challenge = await issueApproval(sql, scope);
    expect(await issueApproval(sql, scope)).toEqual(challenge);
    await expect(requireApproval(sql, scope)).rejects.toThrow('unavailable');
    const sig = await operator.signTypedData(approvalTypedData(challenge));
    const submitted = await Promise.allSettled([
      acceptApproval(sql, scope, sig),
      acceptApproval(sql, scope, sig),
    ]);
    expect(submitted.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await requireApproval(sql, scope)).toBe(scope.intentDigest);
    expect(await approvedForObservation(sql, scope)).toBe(true);
    await sql`UPDATE consent_records SET revoked_at=now() WHERE request_id=${scope.requestId}`;
    await expect(requireApproval(sql, scope)).rejects.toThrow('unavailable');
    expect(await approvedForObservation(sql, scope)).toBe(false);
    expect((await consent(created, operator)).statusCode).toBe(409);
    await sql`UPDATE consent_records SET revoked_at=NULL WHERE request_id=${scope.requestId}`;
    await expect(requireApproval(sql, { ...scope, purpose: 'account_policy' })).rejects.toThrow(
      'unavailable',
    );
    await expect(
      issueApproval(sql, { ...scope, organizationId: other.organization_id }),
    ).rejects.toThrow('unavailable');
    await issueApproval(sql, { ...scope, intentDigest: `0x${'11'.repeat(32)}` });
    await expect(requireApproval(sql, scope)).rejects.toThrow('unavailable');
    await sql`UPDATE organizations SET disabled=true WHERE id=${org.organization_id}`;
    await expect(issueApproval(sql, scope)).rejects.toThrow('unavailable');
  });
  it('isolates organizations for reads, lists, refreshes and pagination cursors', async () => {
    const created = await create();
    const b = { authorization: `Bearer ${other.api_key}`, 'idempotency-key': randomUUID() };
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/agent-requests/${created.request_id}`,
          headers: b,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/agent-requests/${created.request_id}/refresh`,
          headers: b,
          payload: { checks: ['runtime'] },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: '/v1/agent-requests', headers: b })).json().items,
    ).toEqual([]);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/agent-requests?before=${created.request_id}`,
          headers: b,
        })
      ).statusCode,
    ).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/v1/agent-requests' })).statusCode).toBe(401);
  });
  it('paginates every request once with microsecond timestamps and UUID ties', async () => {
    for (const timestamp of [
      '2026-12-04T00:00:00.123900Z',
      '2026-12-04T00:00:00.123900Z',
      '2026-12-04T00:00:00.123800Z',
      '2026-12-04T00:00:00.123100Z',
      '2026-12-04T00:00:00.122999Z',
    ]) {
      const created = await create();
      await sql`UPDATE agent_requests SET created_at = ${timestamp}::timestamptz WHERE id = ${created.request_id}`;
    }
    const expected = await sql<
      { id: string }[]
    >`SELECT id FROM agent_requests WHERE organization_id = ${org.organization_id} ORDER BY created_at DESC, id DESC`;
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < expected.length; page++) {
      const response = await app.inject({
        method: 'GET',
        url: `/v1/agent-requests?limit=1${cursor ? `&before=${cursor}` : ''}`,
        headers: headers(),
      });
      expect(response.statusCode).toBe(200);
      const body: { items: { request_id: string }[]; next_cursor: string | null } = response.json();
      seen.push(...body.items.map((item) => item.request_id));
      cursor = body.next_cursor;
      if (!cursor) break;
    }
    expect(cursor).toBeNull();
    expect(seen).toEqual(expected.map((row) => row.id));
  });
  it('serializes signer nonce reservations in PostgreSQL and preserves signed transactions across reconnect', async () => {
    const sender = '0x1111111111111111111111111111111111111111';
    const journal = postgresTransactionJournal(sql);
    const ids = [randomUUID(), randomUUID()];
    const nonces = await Promise.all(
      ids.map((id) =>
        journal.withSenderLock(sender, async (session) => {
          const nonce = await session.nextNonce(sender);
          const entry = {
            operation_id: id,
            sender,
            chain_id: 11155111,
            nonce,
            intent_hash: '0x01',
            serialized: '0x02',
            transaction_hash: '0x03',
            intent: {
              operation_id: id,
              authorization_digest: '0x04',
              sender,
              chain_id: 11155111,
              to: sender,
              data: '0x',
              value: '0',
            },
          } satisfies JournalEntry;
          await session.save(entry);
          return nonce;
        }),
      ),
    );
    expect(new Set(nonces).size).toBe(2);
    const reconnected = connectDatabase(databaseUrl!, schema);
    try {
      const resumed = await postgresTransactionJournal(reconnected).withSenderLock(
        sender,
        (session) => session.find(ids[0]!),
      );
      expect(resumed?.serialized).toBe('0x02');
    } finally {
      await reconnected.end();
    }
  });
  it('creates once across concurrent retries and rejects changed input', async () => {
    const h = headers();
    const body = input();
    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        app.inject({ method: 'POST', url: '/v1/agent-requests', headers: h, payload: body }),
      ),
    );
    expect(responses.map((response) => response.statusCode).sort()).toEqual([
      200, 200, 200, 200, 200, 200, 200, 201,
    ]);
    expect(new Set(responses.map((r) => r.json().request_id)).size).toBe(1);
    expect(new Set(responses.map((r) => r.json().setup_url)).size).toBe(1);
    expect((await sql`SELECT id FROM agent_requests`).length).toBe(1);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/agent-requests',
          headers: h,
          payload: { ...body, reference: 'different' },
        })
      ).statusCode,
    ).toBe(409);
    const stored = JSON.stringify(await sql`SELECT * FROM agent_requests`);
    expect(stored).not.toContain(h['idempotency-key']);
    const independent = await app.inject({
      method: 'POST',
      url: '/v1/agent-requests',
      headers: { ...h, authorization: 'Bearer ' + other.api_key },
      payload: body,
    });
    expect(independent.statusCode).toBe(201);
    expect(await sql`SELECT DISTINCT key_digest FROM agent_requests`).toHaveLength(2);
    expect(stored).not.toContain(
      new URL(responses[0]!.json().setup_url).pathname.split('/').at(-1),
    );
    expect(JSON.stringify(await sql`SELECT * FROM organizations`)).not.toContain(org.api_key);
  });
  it('rejects expired capabilities and validates strict request scope', async () => {
    const created = await create();
    await sql`UPDATE agent_requests SET setup_expires_at = now() - interval '1 second'`;
    expect(
      (await app.inject({ method: 'GET', url: new URL(created.setup_url).pathname })).statusCode,
    ).toBe(404);
    for (const change of [
      { checks: ['runtime'] },
      { checks: ['operator_consent', 'proof_of_personhood'] },
      { unexpected: true },
      { deadline: 'yesterday' },
      { webhook_url: 'http://localhost' },
    ]) {
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/agent-requests',
            headers: headers(),
            payload: { ...input(), ...change },
          })
        ).statusCode,
      ).toBe(400);
    }
  });
  it('does not enqueue without verified request-specific consent', async () => {
    const created = await create();
    expect(await runOnce(sql, adapters, signer)).toBe(false);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `${new URL(created.setup_url).pathname}/consent`,
          payload: {
            statement: 'generic consent',
            signature: 'x',
            operator: '0x000000000000000000000000000000000000dEaD',
          },
        })
      ).statusCode,
    ).toBe(400);
    delete adapters.verifyConsent;
    expect((await consent(created)).statusCode).toBe(503);
    expect(await runOnce(sql, adapters, signer)).toBe(false);
  });
  it('processes independent checks and signs truthful partial failure with unrequested outcomes', async () => {
    adapters.check = vi.fn(async ({ name }) => {
      if (name === 'sample_task') throw new Error('private provider error');
      return success(name);
    });
    const created = await create(['operator_consent', 'runtime', 'sample_task']);
    expect((await consent(created)).statusCode).toBe(200);
    expect(await runOnce(sql, adapters, signer)).toBe(true);
    const view = await detail(created.request_id);
    expect(view.state).toBe('action_required');
    expect(view.checks.runtime.result).toBe('reachable');
    expect(view.checks.sample_task.result).toBe('unavailable');
    expect(view.checks.proof_of_personhood.result).toBe('not_requested');
    expect(JSON.stringify(view)).not.toContain('private provider error');
    const payload = verifyEnvelope<ResultPayload>(view.signed_result, signer.jwks);
    expect(payload.organization_id).toBe(org.organization_id);
    expect(payload.state).toBe('action_required');
  });
  it('reports measured runtime metrics to the owning organization only', async () => {
    adapters.check = vi.fn(async ({ name }) => ({
      ...success(name),
      ...(name === 'runtime' ? { detail: { latency_ms: 42 } } : {}),
      ...(name === 'sample_task' ? { detail: { duration_ms: 1500 } } : {}),
    }));
    const created = await create(['operator_consent', 'runtime', 'sample_task']);
    const metrics = async (key = org.api_key) =>
      app.inject({
        method: 'GET',
        url: `/v1/agent-requests/${created.request_id}/metrics`,
        headers: { authorization: `Bearer ${key}` },
      });
    const before = runtimeMetricsSchema.parse((await metrics()).json());
    expect(before).toMatchObject({
      agent_mode: null,
      setup_ms: null,
      health_check: null,
      runs_completed: 0,
      cost: null,
    });
    expect((await consent(created)).statusCode).toBe(200);
    expect(await runOnce(sql, adapters, signer)).toBe(true);
    const after = runtimeMetricsSchema.parse((await metrics()).json());
    expect(after).toMatchObject({
      request_id: created.request_id,
      agent_mode: 'provisioned',
      health_check: { result: 'reachable', latency_ms: 42 },
      sample_task_ms: 1500,
      runs_completed: 1,
      cost: { amount_usd: 0, source: 'measured' },
    });
    for (const value of [after.participant_ms, after.setup_ms, after.run_ms])
      expect(value).toEqual(expect.any(Number));
    expect((await metrics(other.api_key)).statusCode).toBe(404);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/agent-requests/${created.request_id}/metrics`,
        })
      ).statusCode,
    ).toBe(401);
  });
  it('requires the receiver audience, fresh evidence and all required checks for admission', async () => {
    const created = await create();
    await consent(created);
    await runOnce(sql, adapters, signer);
    const view = await detail(created.request_id);
    const expected = {
      organizationId: org.organization_id,
      requestId: created.request_id,
      requiredChecks: ['runtime'] as CheckName[],
    };
    expect(verifyResult(view.signed_result, signer.jwks, expected).state).toBe('completed');
    expect(() =>
      verifyResult(view.signed_result, signer.jwks, {
        ...expected,
        organizationId: other.organization_id,
      }),
    ).toThrow('audience');
    expect(() =>
      verifyResult(view.signed_result, signer.jwks, {
        ...expected,
        requiredChecks: ['sample_task'],
      }),
    ).toThrow('missing');
    expect(() =>
      verifyResult(view.signed_result, signer.jwks, {
        ...expected,
        now: new Date(Date.now() + 301_000),
      }),
    ).toThrow('stale');
    expect(() =>
      verifyResult(view.signed_result, signer.jwks, {
        ...expected,
        now: new Date(Date.now() + 3601_000),
      }),
    ).toThrow('expired');
  });
  it.each(['throws', 'missing', 'unavailable'])(
    'recovers consent refresh after a transient verifier failure (%s)',
    async (failure) => {
      const created = await create();
      await consent(created);
      await runOnce(sql, adapters, signer);
      const [prior] =
        await sql`SELECT outcome FROM participant_checks WHERE request_id = ${created.request_id} AND name = 'operator_consent'`;
      const failedCheck = vi.fn(async (): Promise<CheckOutcome> => {
        if (failure === 'throws') throw new Error('temporary verifier outage');
        return { result: 'unavailable', observed_at: new Date().toISOString() };
      });
      if (failure === 'missing') delete adapters.check;
      else adapters.check = failedCheck;
      const refresh = () =>
        app.inject({
          method: 'POST',
          url: `/v1/agent-requests/${created.request_id}/refresh`,
          headers: headers(),
          payload: { checks: ['runtime', 'operator_consent'] },
        });
      expect((await refresh()).statusCode).toBe(202);
      await runOnce(sql, adapters, signer);
      const failed = await detail(created.request_id);
      expect(failed.state).toBe('action_required');
      expect(failed.checks.operator_consent.result).toBe('unavailable');
      expect(failed.checks.runtime.detail.reason).toBe('valid_consent_required');
      expect(failedCheck).toHaveBeenCalledTimes(failure === 'missing' ? 0 : 1);
      const [stored] =
        await sql`SELECT outcome FROM participant_checks WHERE request_id = ${created.request_id} AND name = 'operator_consent'`;
      expect(stored?.outcome).toEqual(prior?.outcome);
      expect(
        verifyEnvelope<ResultPayload>(failed.signed_result, signer.jwks).checks.operator_consent
          .result,
      ).toBe('unavailable');

      adapters.check = vi.fn(async ({ name }) => success(name));
      expect((await refresh()).statusCode).toBe(202);
      await runOnce(sql, adapters, signer);
      const recovered = await detail(created.request_id);
      expect(recovered.state).toBe('completed');
      expect(recovered.checks.operator_consent.result).toBe('verified');
      expect(recovered.checks.runtime.result).toBe('reachable');
      expect(adapters.check).toHaveBeenCalledTimes(2);
      expect(adapters.provisionAgent).toHaveBeenCalledTimes(1);
    },
  );
  it('keeps an unavailable consent checkpoint blocking when a worker resumes the same run', async () => {
    const created = await create();
    await consent(created);
    await runOnce(sql, adapters, signer);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/agent-requests/${created.request_id}/refresh`,
          headers: headers(),
          payload: { checks: ['operator_consent', 'runtime'] },
        })
      ).statusCode,
    ).toBe(202);
    const first = (await claimRun(sql))!;
    const unavailable = { result: 'unavailable', observed_at: new Date().toISOString() };
    await sql`INSERT INTO check_outcomes(run_id, name, outcome) VALUES (${first.id}, 'operator_consent', ${sql.json(unavailable)})`;
    await sql`UPDATE check_runs SET lease_until = now() - interval '1 second' WHERE id = ${first.id}`;
    adapters.check = vi.fn(async ({ name }) => success(name));
    await processRun(sql, (await claimRun(sql))!, adapters, signer);
    expect(adapters.check).not.toHaveBeenCalled();
    const view = await detail(created.request_id);
    expect(view.checks.operator_consent.result).toBe('unavailable');
    expect(view.checks.runtime.detail.reason).toBe('valid_consent_required');
  });
  it('does not let a refresh revive expired consent', async () => {
    const created = await create();
    await consent(created);
    await runOnce(sql, adapters, signer);
    const expired = {
      ...success('operator_consent'),
      observed_at: new Date(Date.now() - 2000).toISOString(),
      expires_at: new Date(Date.now() - 1000).toISOString(),
    };
    await sql`UPDATE participant_checks SET outcome = ${sql.json(jsonValue(expired))} WHERE request_id = ${created.request_id} AND name = 'operator_consent'`;
    adapters.check = vi.fn(async ({ name }) => success(name));
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/agent-requests/${created.request_id}/refresh`,
          headers: headers(),
          payload: { checks: ['operator_consent', 'runtime'] },
        })
      ).statusCode,
    ).toBe(202);
    await runOnce(sql, adapters, signer);
    expect(adapters.check).not.toHaveBeenCalled();
    expect((await detail(created.request_id)).state).toBe('action_required');
  });
  it('stops later operations after a fresh consent check reports revocation', async () => {
    const created = await create();
    await consent(created);
    await runOnce(sql, adapters, signer);
    adapters.check = vi.fn(async ({ name }) => ({ ...success(name), result: 'failed' as const }));
    const refreshed = await app.inject({
      method: 'POST',
      url: `/v1/agent-requests/${created.request_id}/refresh`,
      headers: headers(),
      payload: { checks: ['runtime', 'operator_consent'] },
    });
    expect(refreshed.statusCode).toBe(202);
    await runOnce(sql, adapters, signer);
    const view = await detail(created.request_id);
    expect(view.checks.operator_consent.result).toBe('failed');
    expect(view.checks.runtime.result).toBe('unavailable');
    expect(view.failed_steps).toContain('operator_consent');
    expect(adapters.check).toHaveBeenCalledTimes(1);
    expect(adapters.provisionAgent).toHaveBeenCalledTimes(1);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/agent-requests/${created.request_id}/refresh`,
          headers: headers(),
          payload: { checks: ['operator_consent', 'runtime'] },
        })
      ).statusCode,
    ).toBe(202);
    await runOnce(sql, adapters, signer);
    expect(adapters.check).toHaveBeenCalledTimes(1);
    const [stored] =
      await sql`SELECT outcome FROM participant_checks WHERE request_id = ${created.request_id} AND name = 'operator_consent'`;
    expect(stored?.outcome.result).toBe('failed');
  });
  it('reports missing provisioning explicitly without creating an agent', async () => {
    delete adapters.provisionAgent;
    const created = await create();
    await consent(created);
    await runOnce(sql, adapters, signer);
    const view = await detail(created.request_id);
    expect(view.agent).toBeNull();
    expect(view.failed_steps).toEqual(['provision_agent', 'runtime']);
    expect(verifyEnvelope<ResultPayload>(view.signed_result, signer.jwks).failed_steps).toEqual(
      view.failed_steps,
    );
  });
  it('refreshes selected checks, reuses the agent, hides stale successes while queued, and rejects scope expansion', async () => {
    const created = await create(['operator_consent', 'runtime', 'sample_task']);
    await consent(created);
    await runOnce(sql, adapters, signer);
    const previous = await detail(created.request_id);
    const h = headers();
    const response = await app.inject({
      method: 'POST',
      url: `/v1/agent-requests/${created.request_id}/refresh`,
      headers: h,
      payload: { checks: ['runtime'] },
    });
    expect(response.statusCode).toBe(202);
    expect((await detail(created.request_id)).checks.runtime.result).toBe('pending');
    const replay = await app.inject({
      method: 'POST',
      url: `/v1/agent-requests/${created.request_id}/refresh`,
      headers: h,
      payload: { checks: ['runtime'] },
    });
    expect(replay.json().run_id).toBe(response.json().run_id);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/agent-requests/${created.request_id}/refresh`,
          headers: headers(),
          payload: { checks: ['github_access'] },
        })
      ).statusCode,
    ).toBe(400);
    await runOnce(sql, adapters, signer);
    const next = await detail(created.request_id);
    expect(next.checks.runtime.evidence).not.toEqual(previous.checks.runtime.evidence);
    expect(next.checks.sample_task).toEqual(previous.checks.sample_task);
    expect(adapters.provisionAgent).toHaveBeenCalledTimes(1);
    expect(adapters.check).toHaveBeenCalledTimes(3);
  });
  it('recovers an expired lease, fences an old worker and preserves completed steps across reconnect', async () => {
    const created = await create();
    await consent(created);
    const first = (await claimRun(sql))!;
    expect(await claimRun(sql)).toBeUndefined();
    const record = {
      id: created.request_id,
      mode: 'provisioned',
      endpoint: 'https://agent.example',
      wallets: [],
    };
    await sql`INSERT INTO agents(request_id, record) VALUES (${created.request_id}, ${sql.json(record)})`;
    await sql`INSERT INTO steps(request_id, name, data) VALUES (${created.request_id}, 'provision', ${sql.json(record)})`;
    await sql`INSERT INTO check_outcomes(run_id, name, outcome) VALUES (${first.id}, 'operator_consent', ${sql.json(jsonValue(success('operator_consent')))})`;
    await sql`UPDATE check_runs SET lease_until = now() - interval '1 second' WHERE id = ${first.id}`;
    await app.close();
    await sql.end();
    sql = connectDatabase(databaseUrl!, schema);
    app = buildApp({
      sql,
      signingKey,
      setupSecret: 's'.repeat(48),
      publicUrl: 'https://leash.example',
      adapters,
    });
    const recovered = (await claimRun(sql))!;
    await expect(processRun(sql, first, adapters, signer)).rejects.toThrow('Worker lease lost');
    await processRun(sql, recovered, adapters, signer);
    expect((await detail(created.request_id)).state).toBe('completed');
    expect(adapters.provisionAgent).not.toHaveBeenCalled();
    expect((await sql`SELECT * FROM agents`).length).toBe(1);
  });

  const deadPath = '/v1/webhook-deliveries/dead';
  const retryDelivery = (id: string, key = org.api_key, payload: object = { confirm: true }) =>
    app.inject({
      method: 'POST',
      url: '/v1/webhook-deliveries/' + id + '/retry',
      headers: { authorization: 'Bearer ' + key },
      payload,
    });
  it('keeps request replay safe after a signed report and its delivery expire', async () => {
    adapters.verifyConsent = createAdapters({}, { sql }).verifyConsent!;
    const auth = headers();
    const payload = { ...input(), webhook_url: 'https://receiver.example/hooks' };
    const submit = (body: typeof payload) =>
      app.inject({ method: 'POST', url: '/v1/agent-requests', headers: auth, payload: body });
    const initial = await submit(payload);
    expect(initial.statusCode).toBe(201);
    const created = initial.json<{ request_id: string; setup_url: string }>();
    await consent(created, privateKeyToAccount(generatePrivateKey()));
    await runOnce(sql, adapters, signer);
    const send = vi.fn().mockResolvedValue(204);
    await deliverOnce(sql, send);
    expect(send).toHaveBeenCalledOnce();
    expect((await detail(created.request_id)).signed_result.signature).toBeTruthy();

    // Age the isolated fixture only after the real worker and delivery transactions finish.
    await sql`UPDATE agent_requests SET deadline=now()-interval '721 hours',setup_expires_at=now()-interval '800 hours'`;
    await sql`UPDATE check_runs SET completed_at=now()-interval '790 hours'`;
    await sql`UPDATE consent_records SET verified_at=now()-interval '810 hours',expires_at=now()-interval '721 hours'`;
    await sql`UPDATE outbox SET delivered_at=now()-interval '789 hours'`;
    const apply = (name: string) =>
      retentionCommand(sql, [name, org.organization_id, '--apply', '--workspace-cleared']);
    expect(await apply('final-reports')).toMatchObject({ runs: 0 });
    expect(await apply('consents')).toMatchObject({ consents: 0 });
    expect(await apply('webhook-targets')).toMatchObject({ targets: 0 });
    for (const count of [1, 0]) {
      expect(await apply('deliveries')).toMatchObject({ deliveries: count });
      expect(await apply('webhook-targets')).toMatchObject({ targets: count });
      expect(await apply('consents')).toMatchObject({ consents: count });
      expect(await apply('final-reports')).toMatchObject({ runs: count });
    }
    const replay = await submit(payload);
    expect(replay.statusCode).toBe(200);
    expect(replay.json().request_id).toBe(created.request_id);
    expect(
      (await submit({ ...payload, webhook_url: 'https://receiver.example/other' })).statusCode,
    ).toBe(409);
    expect(await detail(created.request_id)).toMatchObject({
      signed_result: null,
      checks: { runtime: { result: 'unavailable', method: 'retention_expired' } },
    });
    await deliverOnce(sql, send);
    expect(send).toHaveBeenCalledOnce();
    expect(await sql`SELECT id FROM agent_requests WHERE input ? 'webhook_url'`).toHaveLength(0);
    expect(await apply('request-content')).toMatchObject({ requests: 1 });
    expect(await apply('request-content')).toMatchObject({ requests: 0 });
    expect((await submit(payload)).statusCode).toBe(410);
    expect((await submit({ ...payload, reference: 'Different request' })).statusCode).toBe(409);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/v1/agent-requests/' + created.request_id,
          headers: auth,
        })
      ).statusCode,
    ).toBe(404);
    expect(await sql`SELECT id FROM agent_requests WHERE input IS NULL`).toEqual([
      { id: created.request_id },
    ]);
    await deliverOnce(sql, send);
    expect(send).toHaveBeenCalledOnce();
  });

  async function failedDelivery() {
    const operator = privateKeyToAccount(generatePrivateKey());
    adapters.verifyConsent = createAdapters({}, { sql }).verifyConsent!;
    const created = await create(undefined, { webhook_url: 'https://receiver.example/hooks' });
    await consent(created, operator);
    await runOnce(sql, adapters, signer);
    const send = vi.fn().mockResolvedValue(400);
    await deliverOnce(sql, send);
    const id = send.mock.calls[0]![2] as string;
    return { id, created, send };
  }
  it('lists dead webhook metadata by workspace and reserves only one explicit retry', async () => {
    const { id, created, send } = await failedDelivery();
    const list = await app.inject({ method: 'GET', url: deadPath, headers: headers() });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().items).toMatchObject([
      {
        delivery_id: id,
        request_id: created.request_id,
        attempts: 1,
        last_status: 400,
        retried_at: null,
      },
    ]);
    expect(list.body).not.toMatch(/receiver.example|envelope|payload|signature/);
    const elsewhere = await app.inject({
      method: 'GET',
      url: deadPath,
      headers: { authorization: 'Bearer ' + other.api_key },
    });
    expect(elsewhere.json().items).toEqual([]);
    expect((await retryDelivery(id, other.api_key)).statusCode).toBe(404);
    expect(
      (await retryDelivery(id, org.api_key, { confirm: true, url: 'https://other.example/' }))
        .statusCode,
    ).toBe(400);
    const race = await Promise.all([retryDelivery(id), retryDelivery(id)]);
    expect(race.map((r) => r.statusCode).sort()).toEqual([202, 409]);
    send.mockResolvedValue(503);
    await Promise.all([deliverOnce(sql, send), deliverOnce(sql, send)]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
    expect((await retryDelivery(id)).statusCode).toBe(409);
    expect((await sql`SELECT state,attempts FROM outbox`)[0]).toMatchObject({
      state: 'dead',
      attempts: 2,
    });
  });
  it('delivers the original signed event after manual recovery and blocks replay', async () => {
    const { id, send } = await failedDelivery();
    expect((await retryDelivery(id)).statusCode).toBe(202);
    send.mockResolvedValue(204);
    await deliverOnce(sql, send);
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
    expect((await retryDelivery(id)).statusCode).toBe(409);
    expect((await sql`SELECT state,delivered_at FROM outbox`)[0]).toMatchObject({
      state: 'delivered',
      delivered_at: expect.any(Date),
    });
  });
  it.each(['url', 'signature', 'superseded'])('rejects a changed webhook %s', async (change) => {
    const { id } = await failedDelivery();
    if (change === 'url') await sql`UPDATE outbox SET url='https://changed.example/hooks'`;
    if (change === 'signature') await sql`UPDATE outbox SET envelope=envelope-'signature'`;
    if (change === 'superseded') await sql`UPDATE agent_requests SET latest_run_id=NULL`;
    expect((await retryDelivery(id)).statusCode).toBe(409);
  });
  it('allows one recovery at the automatic attempt cap and never replays an abandoned recovery lease', async () => {
    const { id, send } = await failedDelivery();
    await sql`UPDATE outbox SET attempts=8`;
    expect((await retryDelivery(id)).statusCode).toBe(202);
    send.mockImplementationOnce(async () => {
      await sql`UPDATE outbox SET lease_until=now()-interval '1 second'`;
      await deliverOnce(sql, send);
      return 200;
    });
    await deliverOnce(sql, send);
    expect(send).toHaveBeenCalledTimes(2);
    expect((await retryDelivery(id)).statusCode).toBe(409);
    expect((await sql`SELECT state FROM outbox`)[0]?.state).toBe('dead');
  });
  it.each(['before', 'after'])(
    'rejects consent loss %s webhook retry scheduling',
    async (phase) => {
      const { id, send } = await failedDelivery();
      if (phase === 'after') expect((await retryDelivery(id)).statusCode).toBe(202);
      await sql`UPDATE consent_records SET revoked_at=now()`;
      if (phase === 'before') expect((await retryDelivery(id)).statusCode).toBe(409);
      await deliverOnce(sql, send);
      expect(send).toHaveBeenCalledTimes(1);
      expect((await sql`SELECT state FROM outbox`)[0]?.state).toBe('dead');
    },
  );
  it('does not send a queued webhook for an archived workspace', async () => {
    const created = await create(undefined, { webhook_url: 'https://receiver.example/hooks' });
    await consent(created);
    await runOnce(sql, adapters, signer);
    await sql`UPDATE organizations SET disabled=true,archived_at=now() WHERE id=(SELECT organization_id FROM agent_requests WHERE id=${created.request_id})`;
    const send = vi.fn().mockResolvedValue(200);
    await deliverOnce(sql, send);
    expect(send).not.toHaveBeenCalled();
    expect(await sql`SELECT state FROM outbox`).toEqual([{ state: 'dead' }]);
  });
  async function receiverTrial() {
    const operator = privateKeyToAccount(generatePrivateKey());
    adapters.verifyConsent = createAdapters({}, { sql }).verifyConsent!;
    const created = await create(undefined, { webhook_url: 'https://receiver.example/hooks' });
    await consent(created, operator);
    await runOnce(sql, adapters, signer);
    const [row] =
      await sql`SELECT id,run_id,envelope FROM outbox WHERE request_id=${created.request_id}`;
    const keys = await app.inject({ method: 'GET', url: '/.well-known/leash-keys' });
    expect(keys.statusCode).toBe(200);
    const receiver = await independentReceiver(
      keys.json().keys[0],
      org.organization_id,
      created.request_id,
      row!.run_id,
    );
    return { receiver, deliveryId: row!.id as string, envelope: row!.envelope };
  }
  it('accepts only authentic current evidence at the independent HTTP receiver', async () => {
    const { receiver, deliveryId, envelope } = await receiverTrial();
    try {
      const post = (body: unknown, id = deliveryId) => receiver.send('', JSON.stringify(body), id);
      const delivery = verifyEnvelope<DeliveryPayload>(envelope, signer.jwks);
      const report = verifyEnvelope<ResultPayload>(delivery.result, signer.jwks);
      const changed = (patch: Partial<ResultPayload>) =>
        signer.sign({ ...delivery, result: signer.sign({ ...report, ...patch }) });
      const altered = { ...delivery.result, payload: signer.sign({ other: true }).payload };
      for (const invalid of [
        { ...envelope, payload: altered.payload },
        { ...envelope, key_id: 'unknown' },
        signer.sign({ ...delivery, result: altered }),
        signer.sign({ ...delivery, organization_id: other.organization_id }),
        changed({ request_id: randomUUID() }),
        changed({ latest_run_id: randomUUID() }),
        changed({ expires_at: new Date(0).toISOString() }),
        changed({ deadline: new Date(0).toISOString() }),
        changed({ issued_at: new Date(Date.now() + 60000).toISOString() }),
      ])
        expect(await post(invalid)).toBe(400);
      expect(await post(envelope, randomUUID())).toBe(400);
      expect(receiver.effects()).toBe(0);
      await deliverOnce(sql, receiver.send);
      expect(receiver.effects()).toBe(1);
      expect(await sql`SELECT state,last_status FROM outbox`).toEqual([
        { state: 'delivered', last_status: 201 },
      ]);
      expect(await post(changed({ expires_at: new Date(0).toISOString() }))).toBe(400);
    } finally {
      await receiver.close();
    }
  });
  const restoreContainer = process.env.ONLEASH_RESTORE_FIXTURE;
  if (restoreContainer)
    it('restores signed delivery evidence before retrying a lost acknowledgement', async () => {
      const { receiver, deliveryId, envelope } = await receiverTrial();
      try {
        await deliverOnce(sql, async (...args) => {
          await receiver.send(...args);
          throw Error('Lost response');
        });
        expect(receiver.effects()).toBe(1);
        const snapshot = async (db: Database) =>
          db`SELECT id,request_id,run_id,envelope,state,attempts,last_status FROM outbox ORDER BY id`;
        const before = await snapshot(sql);
        expect(before).toMatchObject([
          { id: deliveryId, state: 'pending', attempts: 1, last_status: null },
        ]);
        await restoreFixture(
          restoreContainer,
          schema,
          signingKey,
          async (restored, pem, restoreMs) => {
            const rows = await snapshot(restored);
            expect(rows).toEqual(before);
            const row = rows[0]!;
            expect(row.envelope).toEqual(envelope);
            const delivery = verifyEnvelope<DeliveryPayload>(row.envelope, signer.jwks);
            expect(delivery.delivery_id).toBe(deliveryId);
            const report = verifyResult(delivery.result, signer.jwks, {
              organizationId: org.organization_id,
              requestId: row.request_id,
              requiredChecks: ['runtime'],
            });
            expect(report.run_id).toBe(row.run_id);
            const challenge = { purpose: 'restore-test', nonce: randomUUID() };
            const proof = createResultSigner(pem).sign(challenge);
            expect(verifyEnvelope(proof, signer.jwks)).toEqual(challenge);
            await restored`UPDATE outbox SET next_attempt_at=now() WHERE id=${deliveryId}`;
            expect(await deliverOnce(restored, receiver.send)).toBe(true);
            expect(await snapshot(restored)).toMatchObject([
              { id: deliveryId, state: 'delivered', attempts: 2, last_status: 200 },
            ]);
            expect(await deliverOnce(restored, receiver.send)).toBe(false);
            expect(receiver.effects()).toBe(1);
            expect(await snapshot(sql)).toEqual(before);
            process.stdout.write(
              'Restore evidence: ' +
                JSON.stringify({
                  restoreMs,
                  deliveries: rows.length,
                  attempts: 2,
                  effects: receiver.effects(),
                }) +
                '\n',
            );
          },
        );
      } finally {
        await receiver.close();
      }
    }, 90000);
  it('retries a lost acknowledgement without repeating the receiver effect', async () => {
    const { receiver, deliveryId, envelope } = await receiverTrial();
    try {
      const lost = vi.fn(async (url: string, body: string, id: string) => {
        const status = await receiver.send(url, body, id);
        if (status === 201) throw Error('Response lost after commit');
        return status;
      });
      await deliverOnce(sql, lost);
      expect(receiver.effects()).toBe(1);
      expect(await sql`SELECT state,last_status,attempts FROM outbox`).toEqual([
        { state: 'pending', last_status: null, attempts: 1 },
      ]);
      await sql`UPDATE outbox SET next_attempt_at=now()`;
      await deliverOnce(sql, lost);
      expect(lost.mock.calls).toHaveLength(2);
      expect(lost.mock.calls[1]).toEqual(lost.mock.calls[0]);
      expect(await sql`SELECT state,last_status,attempts FROM outbox`).toEqual([
        { state: 'delivered', last_status: 200, attempts: 2 },
      ]);
      const duplicate = () => receiver.send('', JSON.stringify(envelope), deliveryId);
      expect(await Promise.all([duplicate(), duplicate()])).toEqual([200, 200]);
      expect(receiver.effects()).toBe(1);
      expect(await deliverOnce(sql, lost)).toBe(false);
    } finally {
      await receiver.close();
    }
  });

  it('stops after eight unavailable responses and keeps a scoped dead delivery', async () => {
    const { receiver, deliveryId } = await receiverTrial();
    try {
      const unavailable = vi.fn(async () => 503);
      for (let attempt = 1; attempt <= 8; attempt++) {
        await sql`UPDATE outbox SET next_attempt_at=now()`;
        expect(await deliverOnce(sql, unavailable, () => 0.5)).toBe(true);
        expect(await sql`SELECT state,attempts FROM outbox`).toEqual([
          { state: attempt === 8 ? 'dead' : 'pending', attempts: attempt },
        ]);
      }
      await sql`UPDATE outbox SET next_attempt_at=now()`;
      expect(await deliverOnce(sql, unavailable)).toBe(false);
      expect(unavailable).toHaveBeenCalledTimes(8);
      const list = await app.inject({ method: 'GET', url: deadPath, headers: headers() });
      expect(list.json().items).toMatchObject([
        { delivery_id: deliveryId, attempts: 8, last_status: 503 },
      ]);
      expect(list.body).not.toMatch(/receiver.example|envelope|payload|signature/);
      expect(receiver.effects()).toBe(0);
      expect((await retryDelivery(deliveryId)).statusCode).toBe(202);
      await deliverOnce(sql, receiver.send);
      expect(receiver.effects()).toBe(1);
      expect((await retryDelivery(deliveryId)).statusCode).toBe(409);
      expect(await sql`SELECT state,attempts FROM outbox`).toEqual([
        { state: 'delivered', attempts: 9 },
      ]);
    } finally {
      await receiver.close();
    }
  });
  it('stores result and outbox together, retries the same signed delivery and stops on permanent errors', async () => {
    const created = await create(undefined, { webhook_url: 'https://receiver.example/hooks' });
    await consent(created);
    await runOnce(sql, adapters, signer);
    const send = vi.fn().mockResolvedValueOnce(500).mockResolvedValueOnce(200);
    await deliverOnce(sql, send, () => 0.5);
    await sql`UPDATE outbox SET next_attempt_at = now() - interval '1 second'`;
    await deliverOnce(sql, send);
    expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
    const envelope = JSON.parse(send.mock.calls[0]![1]);
    const payload = verifyEnvelope<DeliveryPayload>(envelope, signer.jwks);
    expect(payload.request_id).toBe(created.request_id);
    expect(payload.delivery_id).toBe(send.mock.calls[0]![2]);
    expect((await sql`SELECT state FROM outbox`)[0]?.state).toBe('delivered');
    await sql`UPDATE outbox SET state = 'pending', next_attempt_at = now()`;
    await deliverOnce(sql, async () => 400);
    expect((await sql`SELECT state FROM outbox`)[0]?.state).toBe('dead');
  });
  it('does not send a ninth webhook after the eighth delivery lease expires', async () => {
    const created = await create(undefined, { webhook_url: 'https://receiver.example/hooks' });
    await consent(created);
    await runOnce(sql, adapters, signer);
    await sql`UPDATE outbox SET state = 'delivering', attempts = 8, lease_until = now() - interval '1 second'`;
    const send = vi.fn(async () => 200);
    await deliverOnce(sql, send);
    expect(send).not.toHaveBeenCalled();
    expect((await sql`SELECT state FROM outbox`)[0]?.state).toBe('dead');
  });
  it('prunes expired participant challenge proofs in bounded batches without removing live credentials or request history', async () => {
    const created = await create();
    const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const hours = [4, 3, 0.5, -1];
    for (const [index, id] of ids.entries()) {
      await sql`INSERT INTO challenges(id,request_id,kind,data,expires_at,consumed_at)
        VALUES (${id},${created.request_id},'wallet','{"message":"private proof"}',now()-${hours[index]!}*interval '1 hour',${index === 0 ? new Date() : null})`;
    }
    await sql`INSERT INTO steps(request_id,name,data) VALUES (${created.request_id},'challenge:wallet',${sql.json({ challenge_id: ids[0]! })})`;
    await pruneExpired(sql, 1);
    expect((await sql`SELECT id FROM challenges ORDER BY expires_at`).map((row) => row.id)).toEqual(
      ids.slice(1),
    );
    await pruneExpired(sql, 1);
    expect((await sql`SELECT id FROM challenges ORDER BY expires_at`).map((row) => row.id)).toEqual(
      ids.slice(2),
    );
    await pruneExpired(sql, 1);
    expect((await sql`SELECT id FROM challenges ORDER BY expires_at`).map((row) => row.id)).toEqual(
      ids.slice(2),
    );
    expect(await sql`SELECT id FROM agent_requests WHERE id=${created.request_id}`).toEqual([
      { id: created.request_id },
    ]);
    expect(
      await sql`SELECT data FROM steps WHERE request_id=${created.request_id} AND name='challenge:wallet'`,
    ).toEqual([{ data: { challenge_id: ids[0] } }]);
  });
  it('uses one-use wallet challenges and separates operator and agent roles', async () => {
    const created = await create(['operator_consent', 'agent_wallet_control']);
    const path = new URL(created.setup_url).pathname;
    const account = privateKeyToAccount(generatePrivateKey());
    async function prove(role: string) {
      const challenge = (
        await app.inject({
          method: 'POST',
          url: `${path}/wallet-challenge`,
          payload: { address: account.address, role },
        })
      ).json();
      const body = {
        challenge_id: challenge.challenge_id,
        signature: await account.signMessage({ message: challenge.message }),
      };
      const response = await app.inject({
        method: 'POST',
        url: `${path}/wallet-verify`,
        payload: body,
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().check.result).toBe('verified');
      expect(
        (await app.inject({ method: 'POST', url: `${path}/wallet-verify`, payload: body }))
          .statusCode,
      ).toBe(409);
    }
    await prove('operator_wallet');
    expect((await app.inject({ method: 'GET', url: path })).json().remaining).toContain(
      'agent_wallet_control',
    );
    await prove('agent_wallet');
    await consent(created);
    await runOnce(sql, adapters, signer);
    const initial = await detail(created.request_id);
    expect(initial.agent.wallets).toHaveLength(2);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/v1/agent-requests/${created.request_id}/refresh`,
          headers: headers(),
          payload: { checks: ['operator_consent', 'agent_wallet_control'] },
        })
      ).statusCode,
    ).toBe(202);
    await runOnce(sql, adapters, signer);
    expect((await detail(created.request_id)).checks.agent_wallet_control).toEqual(
      initial.checks.agent_wallet_control,
    );
  });
  it('rejects cross-request challenge replay and consumes failed attempts', async () => {
    const a = await create(['operator_consent', 'agent_wallet_control']);
    const b = await create(['operator_consent', 'agent_wallet_control']);
    const account = privateKeyToAccount(generatePrivateKey());
    const aPath = new URL(a.setup_url).pathname;
    const challenge = (
      await app.inject({
        method: 'POST',
        url: `${aPath}/wallet-challenge`,
        payload: { address: account.address, role: 'agent_wallet' },
      })
    ).json();
    const body = { challenge_id: challenge.challenge_id, signature: 'invalid' };
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `${new URL(b.setup_url).pathname}/wallet-verify`,
          payload: body,
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (await app.inject({ method: 'POST', url: `${aPath}/wallet-verify`, payload: body })).json()
        .check.result,
    ).toBe('failed');
    expect(
      (await app.inject({ method: 'POST', url: `${aPath}/wallet-verify`, payload: body }))
        .statusCode,
    ).toBe(409);
  });
  it('enforces shared organization quotas independently of process restarts', async () => {
    await app.close();
    app = buildApp({
      sql,
      signingKey,
      setupSecret: 's'.repeat(48),
      publicUrl: 'https://leash.example',
      organizationRateLimit: 2,
    });
    for (let i = 0; i < 2; i++)
      expect((await app.inject({ url: '/v1/agent-requests', headers: headers() })).statusCode).toBe(
        200,
      );
    const denied = await app.inject({ url: '/v1/agent-requests', headers: headers() });
    expect(denied.statusCode).toBe(429);
    expect(denied.headers['retry-after']).toBe('60');
    expect(
      (
        await app.inject({
          url: '/v1/agent-requests',
          headers: { authorization: `Bearer ${other.api_key}` },
        })
      ).statusCode,
    ).toBe(200);
  });
});
