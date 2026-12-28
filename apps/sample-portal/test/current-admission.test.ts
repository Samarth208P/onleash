/// <reference lib="dom" />
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentAdmission } from '../src/server/current-admission.js';
import { address, org, report, request, run, signer } from './fixtures.js';

const chain = vi.hoisted(() => ({ discovery: vi.fn(), policy: vi.fn(), receipt: vi.fn() }));
const getBlock = vi.hoisted(() => vi.fn());
vi.mock('@leash/identity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@leash/identity')>()),
  createIdentityClient: () => ({ getBlock }),
  verifyOnleashDiscovery: chain.discovery,
  readAccountPolicy: chain.policy,
  readResearchReceipt: chain.receipt,
}));

describe('current challenge admission', () => {
  let signed = report();
  let current = true;
  let latestRun = run;
  let fetchResult: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    signed = report();
    current = true;
    latestRun = run;
    vi.stubEnv('LEASH_API_URL', 'https://api.example');
    vi.stubEnv('LEASH_ORGANIZATION_ID', org);
    vi.stubEnv('LEASH_ORGANIZATION_KEY', 'test-server-credential');
    vi.stubEnv('LEASH_RECEIPT_ADDRESS', address);
    vi.stubEnv('LEASH_SEPOLIA_RPC_URL', 'https://rpc.example');
    getBlock.mockReset().mockResolvedValue({
      number: 42n,
      hash: '0x' + 'a'.repeat(64),
      timestamp: BigInt(Math.floor(Date.now() / 1000)),
    });
    for (const read of Object.values(chain))
      read.mockReset().mockResolvedValue({
        result: 'verified',
        expires_at: new Date(Date.now() + 60000).toISOString(),
      });
    fetchResult = vi.fn(async (url: string | URL) => {
      if (String(url) === `https://api.example/v1/agent-requests/${request}`)
        return Response.json({
          state: 'completed',
          latest_run_id: latestRun,
          signed_result: signed,
        });
      if (String(url) === 'https://api.example/.well-known/leash-keys')
        return Response.json(signer.jwks);
      if (String(url) === 'https://api.example/v1/result-status') return Response.json({ current });
      throw Error('Unexpected service');
    });
    vi.stubGlobal('fetch', fetchResult);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('requires a fresh signed report and current chain and issuer evidence for the recorded run', async () => {
    expect(await currentAdmission(request, run)).toMatchObject({ status: 'eligible' });
    expect(fetchResult).toHaveBeenCalledWith(
      new URL(`https://api.example/v1/agent-requests/${request}`),
      expect.objectContaining({
        cache: 'no-store',
        redirect: 'error',
        headers: { authorization: 'Bearer test-server-credential' },
      }),
    );
    expect(chain.policy).toHaveBeenCalledOnce();
    expect(chain.receipt).toHaveBeenCalledOnce();
  });

  it('denies a historical unlock after consent withdrawal', async () => {
    current = false;
    expect(await currentAdmission(request, run)).toMatchObject({ status: 'withheld' });
  });
  it('denies the same signed report after a token transfer', async () => {
    expect((await currentAdmission(request, run)).status).toBe('eligible');
    chain.discovery.mockResolvedValueOnce({
      result: 'failed',
      detail: { reason: 'identity_binding_mismatch' },
    });
    expect((await currentAdmission(request, run)).status).toBe('withheld');
  });
  it('rejects expired receipt permissions even when the report remains current', async () => {
    chain.receipt.mockResolvedValueOnce({
      result: 'verified',
      expires_at: new Date(Date.now() - 1).toISOString(),
    });
    expect((await currentAdmission(request, run)).status).toBe('error');
  });
  it('rejects a stale RPC before sharing a lookup with it', async () => {
    getBlock.mockResolvedValueOnce({ number: 42n, hash: '0x' + 'b'.repeat(64), timestamp: 1n });
    expect((await currentAdmission(request, run)).status).toBe('error');
    expect(chain.discovery).not.toHaveBeenCalled();
  });

  it('waits for a new webhook when the recorded run was superseded', async () => {
    latestRun = randomUUID();
    signed = report({}, false, { run_id: latestRun, latest_run_id: latestRun });
    expect(await currentAdmission(request, run)).toMatchObject({ status: 'withheld' });
    expect(chain.policy).not.toHaveBeenCalled();
  });

  it.each(['expired', 'stale', 'foreign', 'altered'])(
    'denies an %s report before any chain calls',
    async (reason) => {
      if (reason === 'expired')
        signed = report({}, false, { expires_at: new Date(Date.now() - 1).toISOString() });
      if (reason === 'stale') signed = report({ runtime: 600001 });
      if (reason === 'foreign') signed = report({}, false, { organization_id: randomUUID() });
      if (reason === 'altered') signed = { ...signed, signature: 'A'.repeat(86) };
      expect(await currentAdmission(request, run)).toMatchObject({ status: 'error' });
      expect(chain.policy).not.toHaveBeenCalled();
    },
  );

  it.each(Object.keys(chain) as (keyof typeof chain)[])(
    'denies after current %s evidence fails',
    async (key) => {
      chain[key].mockResolvedValue({ result: 'failed' });
      expect(await currentAdmission(request, run)).toMatchObject({ status: 'withheld' });
    },
  );

  it('keeps the challenge locked during an API outage and hides provider details', async () => {
    fetchResult.mockRejectedValue(Error('provider text containing a secret'));
    const result = await currentAdmission(request, run);
    expect(result.status).toBe('error');
    expect(result.message).not.toContain('secret');
  });

  it('does not contact the API without receiver credentials or for malformed request IDs', async () => {
    vi.stubEnv('LEASH_ORGANIZATION_KEY', '');
    expect(await currentAdmission(request, run)).toMatchObject({ status: 'not_evaluated' });
    expect(await currentAdmission('../foreign-request', run)).toMatchObject({ status: 'withheld' });
    expect(fetchResult).not.toHaveBeenCalled();
  });

  it('bounds the current report response', async () => {
    fetchResult.mockResolvedValue(new Response('x'.repeat(1_000_001)));
    expect(await currentAdmission(request, run)).toMatchObject({ status: 'error' });
    expect(chain.policy).not.toHaveBeenCalled();
  });
});
