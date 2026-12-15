/// <reference lib="dom" />
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStore } from '../src/server/store.js';
import { receiveWebhook } from '../src/server/webhook.js';
import { delivery, org, report, request, signer } from './fixtures.js';

describe('receiver webhook', () => {
  beforeEach(() => {
    vi.stubEnv('LEASH_API_URL', 'https://api.example');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === 'https://api.example/.well-known/leash-keys') return Response.json(signer.jwks);
        if (url === 'https://api.example/v1/result-status') return Response.json({ current: true });
        throw Error('Unexpected service');
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('accepts a signed current report once and keeps its decision', async () => {
    const store = memoryStore();
    const d = delivery();
    expect(await receiveWebhook(d.raw, d.delivery_id, store, org)).toEqual({
      status: 200,
      body: { received: true, unlocked: true },
    });
    expect(await store.unlock(request)).toMatchObject({ unlocked: true, status: 'eligible' });
    expect((await receiveWebhook(d.raw, d.delivery_id, store, org)).body).toMatchObject({
      duplicate: true,
    });
  });

  it('does not unlock a failed report', async () => {
    const store = memoryStore();
    const d = delivery(report({}, false, { failed_steps: ['sample_task'] }));
    expect((await receiveWebhook(d.raw, d.delivery_id, store, org)).body).toMatchObject({
      unlocked: false,
    });
  });

  it('rejects a mismatched delivery identifier before writing', async () => {
    const store = memoryStore();
    const d = delivery();
    expect(
      (await receiveWebhook(d.raw, '00000000-0000-4000-8000-000000000000', store, org)).status,
    ).toBe(400);
    expect(await store.unlock(request)).toBeNull();
  });
});
