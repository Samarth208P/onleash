/// <reference lib="dom" />
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStore, type PortalStore } from '../src/server/store.js';
import { receiveWebhook } from '../src/server/webhook.js';
import { address, delivery, org, report, request, signer } from './fixtures.js';

const chain = vi.hoisted(() => ({ discovery: vi.fn(), policy: vi.fn(), receipt: vi.fn() }));
const getBlock = vi.hoisted(() => vi.fn());
vi.mock('@leash/identity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@leash/identity')>()),
  createIdentityClient: () => ({ getBlock }),
  verifyOnleashDiscovery: chain.discovery,
  readAccountPolicy: chain.policy,
  readResearchReceipt: chain.receipt,
}));

describe('receiver webhook', () => {
  let store: PortalStore, current: boolean, keysUp: boolean;
  const receive = (raw: string, header: string | null = null, s: PortalStore | null = store) =>
    receiveWebhook(raw, header, s, org);
  beforeEach(() => {
    store = memoryStore();
    current = true;
    keysUp = true;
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
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === 'https://api.example/.well-known/leash-keys')
          return keysUp ? Response.json(signer.jwks) : new Response('down', { status: 503 });
        if (url === 'https://api.example/v1/result-status') return Response.json({ current });
        throw Error('Unexpected service');
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('verifies both envelopes, unlocks the challenge and acknowledges redelivery once', async () => {
    const d = delivery();
    expect(await receive(d.raw, d.delivery_id)).toEqual({
      status: 200,
      body: { received: true, unlocked: true },
    });
    expect(await store.unlock(request)).toMatchObject({ unlocked: true, status: 'eligible' });
    expect(await receive(d.raw, d.delivery_id)).toMatchObject({
      status: 200,
      body: { duplicate: true },
    });
    expect(chain.receipt).toHaveBeenCalledTimes(1);
  });

  it('rejects a forged, altered or foreign delivery without recording it', async () => {
    const d = delivery();
    const forged = JSON.stringify({ ...JSON.parse(d.raw), signature: 'A'.repeat(86) });
    expect((await receive(forged)).status).toBe(401);
    expect((await receive(d.raw, randomUUID())).status).toBe(400);
    const foreign = delivery(report(), { organization_id: randomUUID() });
    expect((await receive(foreign.raw)).status).toBe(403);
    expect((await receive('not json')).status).toBe(400);
    expect(await store.unlock(request)).toBeNull();
    expect(chain.policy).not.toHaveBeenCalled();
  });

  it('asks Leash to retry only when a retry can help', async () => {
    const d = delivery();
    expect((await receive(d.raw, null, null)).status).toBe(503);
    keysUp = false;
    expect((await receive(d.raw)).status).toBe(503);
    keysUp = true;
    chain.receipt.mockRejectedValueOnce(Error('rpc down'));
    expect((await receive(d.raw)).status).toBe(503);
    expect(await store.unlock(request)).toBeNull();
    // The same bytes succeed once the evidence can be read.
    expect((await receive(d.raw)).body).toMatchObject({ unlocked: true });
  });
  it('retries a reorg or an unavailable chain read without saving a permanent rejection', async () => {
    const d = delivery();
    getBlock.mockResolvedValueOnce({
      number: 42n,
      hash: '0x' + 'b'.repeat(64),
      timestamp: BigInt(Math.floor(Date.now() / 1000)),
    });
    expect((await receive(d.raw)).status).toBe(503);
    chain.discovery.mockResolvedValueOnce({ result: 'unavailable' });
    expect((await receive(d.raw)).status).toBe(503);
    expect(await store.unlock(request)).toBeNull();
    expect((await receive(d.raw)).body).toMatchObject({ unlocked: true });
  });

  it('keeps the challenge locked for an ineligible or stale report', async () => {
    current = false;
    expect((await receive(delivery().raw)).body).toEqual({ received: true, unlocked: false });
    expect(await store.unlock(request)).toMatchObject({ unlocked: false, status: 'withheld' });
    // A required check observed too long ago is an authentic run that does not qualify.
    const stale = delivery(report({ runtime: 600000 }));
    expect(await receive(stale.raw)).toEqual({
      status: 200,
      body: { received: true, unlocked: false, reason: 'not_qualified' },
    });
    expect(await store.unlock(request)).toMatchObject({ unlocked: false, status: 'withheld' });
  });

  it('locks a challenge again when a newer authentic run fails a required check (#23)', async () => {
    const eligible = delivery();
    expect((await receive(eligible.raw)).body).toMatchObject({ unlocked: true });
    const next = randomUUID();
    const failed = delivery(
      report(
        {},
        false,
        {
          run_id: next,
          latest_run_id: next,
          state: 'action_required',
          failed_steps: ['runtime'],
          issued_at: new Date(Date.now() + 1000).toISOString(),
        },
        { runtime: 'unreachable' },
      ),
    );
    expect(await receive(failed.raw, failed.delivery_id)).toEqual({
      status: 200,
      body: { received: true, unlocked: false, reason: 'not_qualified' },
    });
    // The page renders this stored decision, so it now agrees with the acknowledgment.
    expect(await store.unlock(request)).toMatchObject({
      run_id: next,
      unlocked: false,
      status: 'withheld',
    });
    expect(await store.seen(failed.delivery_id)).toBe(true);
    expect((await receive(failed.raw, failed.delivery_id)).body).toMatchObject({ duplicate: true });
    // The failed run was decided from the report alone: no chain read was needed.
    expect(chain.receipt).toHaveBeenCalledTimes(1);
  });

  it('does not let an older failed run unlock or relock a newer decision', async () => {
    expect((await receive(delivery().raw)).body).toMatchObject({ unlocked: true });
    const older = delivery(
      report(
        {},
        false,
        { state: 'action_required', issued_at: new Date(Date.now() - 60000).toISOString() },
        { runtime: 'unreachable' },
      ),
    );
    expect((await receive(older.raw)).body).toMatchObject({ reason: 'not_qualified' });
    expect(await store.unlock(request)).toMatchObject({ unlocked: true, status: 'eligible' });
  });

  it('never lets an unauthentic or misdirected result change a decision', async () => {
    expect((await receive(delivery().raw)).body).toMatchObject({ unlocked: true });
    const failing = report({}, false, { state: 'action_required' }, { runtime: 'unreachable' });
    const notAccepted = { received: true, unlocked: false, reason: 'report_not_accepted' };
    // A failing result with a forged inner signature, wrapped in a validly signed delivery.
    const forged = delivery({ ...failing, signature: 'A'.repeat(86) });
    expect((await receive(forged.raw)).body).toEqual(notAccepted);
    // A failing result signed for another request, or one that is not the latest run.
    const otherRequest = delivery(report({}, false, { request_id: randomUUID() }));
    expect((await receive(otherRequest.raw)).body).toEqual(notAccepted);
    const notLatest = delivery(
      report({}, false, { latest_run_id: randomUUID(), state: 'action_required' }),
    );
    expect((await receive(notLatest.raw)).body).toEqual(notAccepted);
    // An expired failing result.
    const expired = delivery(
      report({}, false, { expires_at: new Date(Date.now() - 1000).toISOString() }),
    );
    expect((await receive(expired.raw)).body).toEqual(notAccepted);
    expect(await store.unlock(request)).toMatchObject({ unlocked: true, status: 'eligible' });
    for (const d of [forged, otherRequest, notLatest, expired])
      expect(await store.seen(d.delivery_id)).toBe(false);
  });

  it.each([
    ['a missing Sepolia RPC', 'LEASH_SEPOLIA_RPC_URL', ''],
    ['a missing receipt address', 'LEASH_RECEIPT_ADDRESS', ''],
    ['an invalid receipt address', 'LEASH_RECEIPT_ADDRESS', '0x1234'],
  ])(
    'asks Leash to retry instead of consuming a delivery with %s (#24)',
    async (_, name, value) => {
      vi.stubEnv(name, value);
      const d = delivery();
      expect(await receive(d.raw, d.delivery_id)).toEqual({
        status: 503,
        body: { error: 'receiver_not_configured' },
      });
      expect(await store.seen(d.delivery_id)).toBe(false);
      expect(await store.unlock(request)).toBeNull();
      // Configuration restored while the report is fresh: the same delivery is evaluated.
      vi.stubEnv('LEASH_SEPOLIA_RPC_URL', 'https://rpc.example');
      vi.stubEnv('LEASH_RECEIPT_ADDRESS', address);
      expect(await receive(d.raw, d.delivery_id)).toEqual({
        status: 200,
        body: { received: true, unlocked: true },
      });
      expect((await receive(d.raw, d.delivery_id)).body).toMatchObject({ duplicate: true });
    },
  );

  it('keeps a genuinely ineligible report final even without chain configuration', async () => {
    vi.stubEnv('LEASH_SEPOLIA_RPC_URL', '');
    const ineligible = delivery(report({}, false, { agent: null }));
    expect(await receive(ineligible.raw)).toEqual({
      status: 200,
      body: { received: true, unlocked: false },
    });
    expect(await store.unlock(request)).toMatchObject({ unlocked: false, status: 'withheld' });
    expect(await store.seen(ineligible.delivery_id)).toBe(true);
  });

  it('does not let an older run overwrite a newer decision', async () => {
    const newer = delivery();
    expect((await receive(newer.raw)).body).toMatchObject({ unlocked: true });
    current = false;
    const older = delivery(
      report({}, false, { issued_at: new Date(Date.now() - 60000).toISOString() }),
    );
    await receive(older.raw);
    expect(await store.unlock(request)).toMatchObject({ unlocked: true });
  });
});
