import Fastify from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import { registerHostedWorker } from '../src/hosted-worker.js';
import { handleHostedWorker } from '../src/on-demand-worker.js';
import * as batch from '../src/worker-batch.js';

const secret = 'test'.repeat(10);
const origin = 'https://worker.example';
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('checks both service bindings and wakes only for successful queue operations', async () => {
  vi.stubEnv('ONLEASH_WORKER_ORIGIN', origin);
  vi.stubEnv('LEASH_WORKER_SECRET', secret);
  vi.stubEnv('LEASH_EXTERNAL_WORKER', 'true');
  const post = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', post);
  const provision = vi.fn().mockResolvedValue({});
  const app = Fastify();
  app.get('/ready', async () => 'ready');
  app.post('/jobs', async (_, reply) => reply.code(202).send({}));
  app.post('/owner/actions/:id/approve', async () => ({}));
  app.post('/denied/approve', async (_, reply) => reply.code(403).send({}));
  registerHostedWorker(app, { provision, execute: vi.fn() });
  try {
    for (const url of ['/ready', '/ready']) expect((await app.inject(url)).statusCode).toBe(200);
    expect(provision).toHaveBeenCalledTimes(1);
    for (const url of ['/jobs', '/owner/actions/1/approve', '/denied/approve'])
      await app.inject({ method: 'POST', url });
    expect(post.mock.calls.map(([url]) => url)).toEqual([
      origin + '/api/ready',
      origin + '/api/drain',
      origin + '/api/drain',
    ]);
    expect(post).toHaveBeenCalledWith(
      origin + '/api/drain',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        headers: { authorization: 'Bearer ' + secret },
      }),
    );
  } finally {
    await app.close();
  }
});

it('keeps the deployed drain separate from readiness and refuses incomplete configuration', async () => {
  vi.stubEnv('ONLEASH_WORKER_MODE', 'drain');
  vi.stubEnv('LEASH_EXTERNAL_WORKER', 'false');
  vi.stubEnv('ONLEASH_DATABASE_FINGERPRINT', 'test');
  vi.stubEnv('LEASH_WORKER_SECRET', secret);
  vi.stubEnv('LEASH_RUNTIME_URL', origin);
  vi.stubEnv('LEASH_RUNTIME_SECRET', '');
  const run = vi.spyOn(batch, 'runWorkerBatch').mockResolvedValue(undefined);
  const call = (path: string, token = secret) =>
    handleHostedWorker(
      new Request(origin + path, { method: 'POST', headers: { authorization: 'Bearer ' + token } }),
    );
  expect((await call('/api/drain')).status).toBe(404);
  vi.stubEnv('LEASH_RUNTIME_SECRET', secret);
  expect((await call('/api/drain', 'incorrect')).status).toBe(404);
  expect((await call('/api/drain?trigger=1')).status).toBe(404);
  for (const [body, status] of [
    ['', 204],
    ['payload', 404],
  ] as const) {
    const request = new Request(origin + '/api/ready', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + secret },
      body,
    });
    expect((await handleHostedWorker(request)).status).toBe(status);
  }
  expect((await call('/api/ready')).status).toBe(204);
  expect((await call('/api/drain')).status).toBe(204);
  expect(run.mock.calls).toEqual([
    ['ready', 30000],
    ['ready', 30000],
    ['drain', 30000],
  ]);
});
