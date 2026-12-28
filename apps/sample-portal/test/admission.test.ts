/// <reference lib="dom" />
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { chainPrivacy, newChainOpening } from '@leash/identity';
import { inspectResult } from '../src/app/verify.js';
import { address, hash, org, report, request, run, signer } from './fixtures.js';

const chain = vi.hoisted(() => ({ discovery: vi.fn(), policy: vi.fn(), receipt: vi.fn() }));
const getBlock = vi.hoisted(() => vi.fn());
vi.mock('@leash/identity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@leash/identity')>()),
  createIdentityClient: () => ({ getBlock }),
  verifyOnleashDiscovery: chain.discovery,
  readAccountPolicy: chain.policy,
  readResearchReceipt: chain.receipt,
}));
describe('receiver admission', () => {
  let current = true;
  let fetchResult: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    current = true;
    vi.stubEnv('LEASH_API_URL', 'https://api.example');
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
    fetchResult = vi.fn(async (url: string) => {
      if (url === 'https://api.example/.well-known/leash-keys') return Response.json(signer.jwks);
      if (url === 'https://api.example/v1/result-status') return Response.json({ current });
      throw Error('Unexpected service');
    });
    vi.stubGlobal('fetch', fetchResult);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it('requires verified current identity, policy, matching qualified receipt and issuer status', async () => {
    const signed = report();
    const result = await inspectResult(JSON.stringify(signed), org, request);
    expect(result).toMatchObject({
      ok: true,
      data: { admission: 'Eligible for admission at the time of this check.' },
    });
    expect(chain.receipt).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: request, expectedResultHash: hash }),
      42n,
    );
    expect(fetchResult).toHaveBeenLastCalledWith(
      'https://api.example/v1/result-status',
      expect.objectContaining({
        body: JSON.stringify({ request_id: request, run_id: run, signature: signed.signature }),
      }),
    );
    current = false;
    expect(await inspectResult(JSON.stringify(signed), org, request)).toMatchObject({
      ok: true,
      data: { admission: expect.stringContaining('withheld') },
    });
  });
  it.each(Object.keys(chain) as (keyof typeof chain)[])('withholds when %s fails', async (key) => {
    chain[key].mockResolvedValue({ result: 'failed' });
    expect(await inspectResult(JSON.stringify(report()), org, request)).toMatchObject({
      ok: true,
      data: { admission: expect.stringContaining('withheld') },
    });
  });
  it('checks private references and a blinded result against the signed report', async () => {
    const opening = newChainOpening();
    const binding = chainPrivacy(request, opening);
    const signed = report({}, false, { chain_opening: opening });
    const result = await inspectResult(JSON.stringify(signed), org, request);
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toContain(opening);
    expect(chain.discovery).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      {
        requestId: request,
        opening,
      },
      42n,
    );
    expect(chain.receipt).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: binding.accountId,
        expectedResultHash: binding.resultCommitment(hash),
      }),
      42n,
    );
    expect(chain.policy.mock.calls[0]?.slice(-2)).toEqual([binding.accountId, 42n]);
    expect(getBlock).toHaveBeenLastCalledWith({ blockNumber: 42n });
  });
  it('honors the original wallet proof window while retaining five-minute freshness for other checks', async () => {
    expect(
      await inspectResult(JSON.stringify(report({ agent_wallet_control: 600000 })), org, request),
    ).toMatchObject({ ok: true, data: { admission: expect.stringContaining('Eligible') } });
    expect(
      await inspectResult(
        JSON.stringify(report({ agent_wallet_control: 600000 }, true)),
        org,
        request,
      ),
    ).toMatchObject({ ok: false });
    expect(
      await inspectResult(JSON.stringify(report({ agent_wallet_control: 3600001 })), org, request),
    ).toMatchObject({ ok: false });
    expect(
      await inspectResult(JSON.stringify(report({ runtime: 600000 })), org, request),
    ).toMatchObject({ ok: false });
  });
  it('rejects a changed signature before reading the chain', async () => {
    const altered = { ...report(), signature: 'A'.repeat(86) };
    expect(await inspectResult(JSON.stringify(altered), org, request)).toMatchObject({ ok: false });
    expect(chain.policy).not.toHaveBeenCalled();
  });
});
