import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import * as client from '../src/lib/participant/client';
import * as mock from './participant-fixture';
import { closedMessage, outcomeMessage } from '../src/lib/participant/messages';
import { participantViewSchema } from '../src/lib/participant/schema';

const token = mock.MOCK_SETUP_TOKEN;

async function view() {
  const result = await mock.getParticipant(token);
  if (!result.ok) throw new Error(result.code);
  return result.data;
}

describe('mock participant API', () => {
  beforeEach(() => mock.resetMock());

  it('serves a view that parses with the participant schema', async () => {
    const data = await view();
    expect(participantViewSchema.parse(data)).toEqual(data);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(data.remaining).toEqual(['operator_consent', 'github_access', 'agent_wallet_control']);
  });

  it('rejects unknown setup tokens like the API', async () => {
    const result = await mock.getParticipant('x'.repeat(43));
    expect(result).toMatchObject({ ok: false, status: 404, code: 'not_found' });
  });

  it('requires the exact consent statement and records the signer', async () => {
    const operator = privateKeyToAccount(generatePrivateKey());
    const statement = (await view()).consent_statement;
    const mismatch = await mock.postConsent(token, {
      statement: `${statement} `,
      signature: await operator.signMessage({ message: `${statement} ` }),
      operator: operator.address,
    });
    expect(mismatch).toMatchObject({ ok: false, code: 'consent_mismatch' });

    const other = privateKeyToAccount(generatePrivateKey());
    const wrongSigner = await mock.postConsent(token, {
      statement,
      signature: await other.signMessage({ message: statement }),
      operator: operator.address,
    });
    expect(wrongSigner).toMatchObject({ ok: true, data: { check: { result: 'failed' } } });

    const result = await mock.postConsent(token, {
      statement,
      signature: await operator.signMessage({ message: statement }),
      operator: operator.address,
    });
    expect(result).toMatchObject({ ok: true, data: { check: { result: 'verified' } } });
    if (result.ok) {
      expect(result.data.check.evidence).toEqual([
        { kind: 'operator_address', ref: operator.address },
      ]);
      expect(result.data.check.detail).toMatchObject({ mock: true });
    }
    expect((await view()).remaining).not.toContain('operator_consent');
  });

  it('marks an installation without the repository as failed', async () => {
    const result = await mock.postGithubInstalled(token, {
      installation_id: mock.MOCK_INSTALLATION_WITHOUT_REPO,
      state: 'mock-install-state-not-verified',
    });
    expect(result).toMatchObject({
      ok: true,
      data: { check: { result: 'failed', detail: { reason: 'repository_not_granted' } } },
    });
    expect((await view()).remaining).toContain('github_access');
  });

  it('reports GitHub not answering as unavailable, not failed', async () => {
    const result = await mock.postGithubInstalled(token, {
      installation_id: mock.MOCK_INSTALLATION_UNAVAILABLE,
      state: 'mock-install-state-not-verified',
    });
    expect(result).toMatchObject({ ok: true, data: { check: { result: 'unavailable' } } });
    expect((await view()).remaining).toContain('github_access');
  });

  it('consumes a wallet challenge once and checks the signer', async () => {
    const wallet = privateKeyToAccount(generatePrivateKey());
    const other = privateKeyToAccount(generatePrivateKey());

    const first = await mock.postWalletChallenge(token, {
      address: wallet.address,
      role: 'agent_wallet',
    });
    if (!first.ok) throw new Error(first.code);
    const wrong = await mock.postWalletVerify(token, {
      challenge_id: first.data.challenge_id,
      signature: await other.signMessage({ message: first.data.message }),
    });
    expect(wrong).toMatchObject({ ok: true, data: { check: { result: 'failed' } } });
    const replay = await mock.postWalletVerify(token, {
      challenge_id: first.data.challenge_id,
      signature: await wallet.signMessage({ message: first.data.message }),
    });
    expect(replay).toMatchObject({ ok: false, status: 409, code: 'challenge_used_or_expired' });

    const second = await mock.postWalletChallenge(token, {
      address: wallet.address,
      role: 'agent_wallet',
    });
    if (!second.ok) throw new Error(second.code);
    const right = await mock.postWalletVerify(token, {
      challenge_id: second.data.challenge_id,
      signature: await wallet.signMessage({ message: second.data.message }),
    });
    expect(right).toMatchObject({ ok: true, data: { check: { result: 'verified' } } });
  });

  it('starts processing and closes the link once every step is verified', async () => {
    const operator = privateKeyToAccount(generatePrivateKey());
    const statement = (await view()).consent_statement;
    await mock.postConsent(token, {
      statement,
      signature: await operator.signMessage({ message: statement }),
      operator: operator.address,
    });
    await mock.postGithubInstalled(token, {
      installation_id: mock.MOCK_INSTALLATION_GRANTED,
      state: 'mock-install-state-not-verified',
    });
    const challenge = await mock.postWalletChallenge(token, {
      address: operator.address,
      role: 'agent_wallet',
    });
    if (!challenge.ok) throw new Error(challenge.code);
    await mock.postWalletVerify(token, {
      challenge_id: challenge.data.challenge_id,
      signature: await operator.signMessage({ message: challenge.data.message }),
    });

    const done = await view();
    expect(done).toMatchObject({ state: 'provisioning', remaining: [] });
    const late = await mock.postWalletChallenge(token, {
      address: operator.address,
      role: 'agent_wallet',
    });
    expect(late).toMatchObject({ ok: false, status: 409, code: 'request_locked' });
  });
});

describe('participant API client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('uses the real API even if an obsolete mock flag is set', async () => {
    vi.stubEnv('LEASH_API_MOCK', '1');
    vi.stubEnv('NODE_ENV', 'production');
    const fetch = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    await client.getParticipant(token);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('does not call the API for malformed tokens', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await client.getParticipant('../v1/agent-requests')).toMatchObject({ status: 404 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('passes through API errors and rejects unexpected responses', async () => {
    vi.stubEnv('LEASH_API_MOCK', '0');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          {
            error: {
              code: 'adapter_unavailable',
              message: 'Operator consent verification is not configured',
            },
            request_id: 'req-1',
          },
          { status: 503 },
        ),
      ),
    );
    expect(
      await client.postConsent(token, { statement: 's', signature: '0x', operator: '0x' }),
    ).toEqual({
      ok: false,
      status: 503,
      code: 'adapter_unavailable',
      message: 'Operator consent verification is not configured',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ unexpected: true })),
    );
    expect(await client.getParticipant(token)).toMatchObject({
      ok: false,
      code: 'unexpected_response',
    });
  });
});

describe('participant messages', () => {
  const observed_at = '2026-12-04T00:00:00.000Z';

  it('keeps the failure text for failed checks only', () => {
    expect(outcomeMessage({ result: 'verified', observed_at }, 'bad signature')).toBeNull();
    expect(outcomeMessage({ result: 'failed', observed_at }, 'bad signature')).toEqual({
      tone: 'error',
      text: 'bad signature',
    });
    const unavailable = outcomeMessage({ result: 'unavailable', observed_at }, 'bad signature');
    expect(unavailable?.tone).toBe('info');
    expect(unavailable?.text).not.toContain('bad signature');
    expect(unavailable?.text).toMatch(/couldn't check this step right now/);
  });

  it('describes each closed request state separately', () => {
    expect(closedMessage('provisioning')).toMatchObject({ tone: 'info' });
    expect(closedMessage('provisioning').text).toMatch(/setting up the agent/);
    expect(closedMessage('completed').text).toMatch(/finished/);
    expect(closedMessage('completed').text).not.toMatch(/setting up the agent/);
    const failed = closedMessage('action_required');
    expect(failed.tone).toBe('attention');
    expect(failed.text).toMatch(/Contact the organizer/);
    expect(failed.text).not.toMatch(/Nothing left for you to do|setting up the agent/);
  });
});
