import { describe, expect, it } from 'vitest';
import { createAdapters } from '../src/integrations.js';
import type { OperationContext } from '../src/adapters.js';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { ConsentRecord } from '@onleash/operator';
import { newNonce, signVerifiedState, type GithubAppApi } from '@onleash/github';
import { consentStatement } from '../src/app.js';
import { validateOutcome } from '../src/outcomes.js';
import type { RequestRow } from '../src/database.js';
import type { InstallationRecord, ParticipantStore } from '../src/participant-store.js';

describe('read-only chain adapter configuration', () => {
  it('does not enable chain reads without explicit RPC configuration', () => {
    expect(createAdapters({})).toEqual({});
  });
  it('keeps unimplemented checks unavailable and never installs provisioning', async () => {
    const adapters = createAdapters({ LEASH_SEPOLIA_RPC_URL: 'https://rpc.example' });
    expect(adapters.provisionAgent).toBeUndefined();
    const context = { signal: new AbortController().signal } as OperationContext;
    const result = await adapters.check!({ ...context, name: 'ens_binding', agent: null });
    expect(result.result).toBe('unavailable');
    expect(
      (await adapters.check!({ ...context, name: 'ens_resolution', agent: null })).result,
    ).toBe('unavailable');
  });
  it('honors cancellation before starting a chain read', async () => {
    const adapters = createAdapters({ LEASH_SEPOLIA_RPC_URL: 'https://rpc.example' });
    const context = { signal: AbortSignal.abort() } as OperationContext;
    await expect(
      adapters.check!({ ...context, name: 'ens_resolution', agent: null }),
    ).rejects.toThrow();
  });
});

describe('participant adapters', () => {
  const secret = 's'.repeat(32);
  const row = {
    id: '00000000-0000-4000-8000-000000000001',
    organization_id: '00000000-0000-4000-8000-000000000002',
    input: {
      reference: 'r',
      action: 'provision',
      checks: ['operator_consent', 'github_access'],
      resource_scope: { repo: 'owner/repo', permissions: ['contents:read'] },
      deadline: new Date(Date.now() + 3600_000).toISOString(),
      template: 'github-research-v1',
      test_id: 'repo-summary-v1',
    },
    state: 'participant_action_required',
    input_hash: 'a'.repeat(64),
    setup_expires_at: new Date(Date.now() + 3600_000),
    deadline: new Date(Date.now() + 3600_000),
    created_at: new Date(),
    latest_run_id: null,
  } as RequestRow;
  function memoryStore() {
    const consents = new Map<string, ConsentRecord>();
    const nonces = new Set<string>();
    const installations = new Map<string, InstallationRecord>();
    const store: ParticipantStore = {
      consent: {
        save: async (record) => void consents.set(record.requestId, record),
        get: async (id) => consents.get(id) ?? null,
      },
      consumeNonce: async (nonce) => !nonces.has(nonce) && !!nonces.add(nonce),
      saveInstallation: async (record) => void installations.set(record.requestId, record),
      getInstallation: async (id) => installations.get(id) ?? null,
      getRequest: async (id) => (id === row.id ? row : null),
    };
    return { store, consents, installations };
  }
  const github: GithubAppApi = {
    getInstallation: async (id) => ({
      id,
      suspended_at: null,
      permissions: { contents: 'read', metadata: 'read' },
      repository_selection: 'selected',
      account: { login: 'owner' },
    }),
    createRepoToken: async () => ({ token: 'secret-token', expires_at: '2030-01-01T00:00:00Z' }),
    readRepo: async () => {},
  };
  const context = {
    requestId: row.id,
    organizationId: row.organization_id,
    operationId: 'op',
    input: row.input,
    signal: new AbortController().signal,
  } as OperationContext;
  const verifiedState = (overrides: { requestId?: string; installationId?: number } = {}) =>
    signVerifiedState(
      {
        requestId: overrides.requestId ?? row.id,
        nonce: newNonce(),
        installationId: overrides.installationId ?? 42,
        githubUserId: 9,
        githubLogin: 'octo',
      },
      secret,
    );

  it('enables only consent without GitHub configuration', () => {
    const adapters = createAdapters({}, { store: memoryStore().store });
    expect(adapters.verifyConsent).toBeDefined();
    expect(adapters.githubInstalled).toBeUndefined();
  });

  it('records consent and re-verifies it on refresh', async () => {
    const { store, consents } = memoryStore();
    const adapters = createAdapters({}, { store });
    const account = privateKeyToAccount(generatePrivateKey());
    const statement = consentStatement(row);
    const outcome = await adapters.verifyConsent!({
      ...context,
      statement,
      signature: await account.signMessage({ message: statement }),
      operator: account.address,
    });
    expect(validateOutcome('operator_consent', outcome).result).toBe('verified');
    expect(consents.get(row.id)?.operator).toBe(account.address);
    const check = (agent = null) =>
      adapters.check!({ ...context, name: 'operator_consent', agent });
    expect((await check()).result).toBe('verified');
    consents.set(row.id, { ...consents.get(row.id)!, revokedAt: new Date(Date.now() - 1000) });
    expect((await check()).detail).toEqual({ reason: 'consent_revoked' });
  });

  it('binds GitHub installs to the signed state and refuses replays', async () => {
    const { store, installations } = memoryStore();
    const adapters = createAdapters({ LEASH_GITHUB_STATE_SECRET: secret }, { store, github });
    const state = verifiedState();
    const outcome = await adapters.githubInstalled!({ ...context, installationId: 42, state });
    expect(validateOutcome('github_access', outcome).result).toBe('verified');
    expect(JSON.stringify(outcome)).not.toContain('secret-token');
    expect(installations.get(row.id)).toMatchObject({ installationId: 42, githubLogin: 'octo' });
    expect(
      (await adapters.githubInstalled!({ ...context, installationId: 42, state })).detail,
    ).toEqual({ reason: 'state_replayed' });
    expect((await adapters.check!({ ...context, name: 'github_access', agent: null })).result).toBe(
      'verified',
    );
  });

  it.each([
    [{ requestId: '00000000-0000-4000-8000-000000000003' }, 'state_request_mismatch'],
    [{ installationId: 43 }, 'state_installation_mismatch'],
  ])('rejects a state for %j', async (overrides, reason) => {
    const adapters = createAdapters(
      { LEASH_GITHUB_STATE_SECRET: secret },
      { store: memoryStore().store, github },
    );
    const state = verifiedState(overrides);
    expect(
      (await adapters.githubInstalled!({ ...context, installationId: 42, state })).detail,
    ).toEqual({ reason });
  });

  it('rejects forged states and reports a missing installation on refresh', async () => {
    const adapters = createAdapters(
      { LEASH_GITHUB_STATE_SECRET: secret },
      { store: memoryStore().store, github },
    );
    const forged = signVerifiedState(
      {
        requestId: row.id,
        nonce: newNonce(),
        installationId: 42,
        githubUserId: 9,
        githubLogin: 'o',
      },
      'x'.repeat(32),
    );
    expect(
      (await adapters.githubInstalled!({ ...context, installationId: 42, state: forged })).detail,
    ).toEqual({ reason: 'state_invalid' });
    expect(
      (await adapters.check!({ ...context, name: 'github_access', agent: null })).detail,
    ).toEqual({ reason: 'installation_missing' });
    expect(
      (await adapters.check!({ ...context, name: 'team_membership', agent: null })).result,
    ).toBe('unavailable');
  });
});
