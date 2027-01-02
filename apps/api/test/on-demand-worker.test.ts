import { generateKeyPairSync, randomUUID } from 'node:crypto';
import * as batch from '../src/worker-batch.js';
import { afterEach, expect, it, vi } from 'vitest';
import { connectDatabase, migrate } from '../src/database.js';
import { handleHostedReadiness, handleWorkerRequest } from '../src/on-demand-worker.js';

const url = process.env.TEST_DATABASE_URL;
const local = url && ['127.0.0.1', 'localhost'].includes(new URL(url).hostname);
const secret = randomUUID();
function call(path: string, options: RequestInit = {}) {
  return handleWorkerRequest(
    new Request('https://worker.example' + path, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + secret },
      ...options,
    }),
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('requires explicit worker mode, exact routes and authenticated empty POSTs', async () => {
  vi.stubEnv('LEASH_WORKER_SECRET', secret);
  vi.stubEnv('LEASH_EXTERNAL_WORKER', 'false');
  vi.stubEnv('ONLEASH_WORKER_MODE', undefined);
  expect((await call('/ready')).status).toBe(404);
  vi.stubEnv('ONLEASH_WORKER_MODE', 'ready');
  for (const response of await Promise.all([
    call('/drain'),
    call('/ready?drain=true'),
    call('/ready', { method: 'GET' }),
    call('/ready', { body: 'drain' }),
    call('/ready', { headers: {} }),
    call('/ready', { headers: { authorization: 'Bearer invalid' } }),
  ])) {
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('');
    expect(response.headers.get('cache-control')).toBe('no-store');
  }
  vi.stubEnv('LEASH_EXTERNAL_WORKER', 'true');
  expect((await call('/ready')).status).toBe(404);
});

it('restricts the hosted entrypoint to the isolated readiness configuration', async () => {
  vi.stubEnv('LEASH_WORKER_SECRET', secret);
  vi.stubEnv('LEASH_EXTERNAL_WORKER', 'false');
  vi.stubEnv('ONLEASH_DATABASE_FINGERPRINT', 'fixture');
  vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'false');
  vi.stubEnv('ONLEASH_WORKER_MODE', 'ready');
  const run = vi.spyOn(batch, 'runWorkerBatch').mockResolvedValue(undefined);
  const probe = (path = '/api/ready', options: RequestInit = {}) =>
    handleHostedReadiness(
      new Request('https://worker.example' + path, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + secret },
        ...options,
      }),
    );
  expect((await probe()).status).toBe(204);
  expect(run).toHaveBeenCalledWith('ready', 30000);
  for (const path of ['/ready', '/api/drain', '/drain', '/api/ready?drain=1']) {
    expect((await probe(path)).status).toBe(404);
  }
  for (const options of [{ method: 'GET' }, { body: 'drain' }, { headers: {} }]) {
    expect((await probe('/api/ready', options)).status).toBe(404);
  }
  vi.stubEnv('ONLEASH_WORKER_MODE', 'drain');
  expect((await probe()).status).toBe(404);
  vi.stubEnv('ONLEASH_WORKER_MODE', 'ready');
  vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'true');
  expect((await probe()).status).toBe(404);
  vi.stubEnv('ONLEASH_ACTIONS_ENABLED', 'false');
  vi.stubEnv('ONLEASH_DATABASE_FINGERPRINT', undefined);
  expect((await probe()).status).toBe(404);
  expect(run).toHaveBeenCalledTimes(1);
});

it.skipIf(!local)(
  'isolates readiness from queue maintenance and refuses stale ledgers',
  async () => {
    const schema = 'test_' + randomUUID().replaceAll('-', '');
    const sql = connectDatabase(url!, schema);
    const provider = vi.fn(() => {
      throw Error('Unexpected external request');
    });
    vi.stubGlobal('fetch', provider);
    vi.stubEnv('LEASH_WORKER_SECRET', secret);
    vi.stubEnv('LEASH_EXTERNAL_WORKER', 'false');
    vi.stubEnv('ONLEASH_WORKER_MODE', 'ready');
    vi.stubEnv('DATABASE_URL', url!);
    vi.stubEnv('DATABASE_SCHEMA', schema);
    vi.stubEnv('LEASH_SIGNING_KEY_FILE', '');
    vi.stubEnv(
      'LEASH_SIGNING_KEY',
      generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    );
    vi.stubEnv('LEASH_SETUP_SECRET', randomUUID());
    try {
      await sql`CREATE SCHEMA ${sql(schema)}`;
      await migrate(sql);
      await sql`INSERT INTO rate_buckets(subject,window_start,count) VALUES ('stale',now()-interval '1 day',1)`;
      const concurrent = await Promise.all([call('/ready'), call('/ready')]);
      expect(concurrent.map((r) => r.status)).toEqual([204, 409]);
      vi.stubEnv('ONLEASH_WORKER_MODE', 'drain');
      expect((await call('/ready')).status).toBe(204);
      expect(await sql`SELECT 1 FROM rate_buckets`).toHaveLength(1);
      expect((await call('/drain')).status).toBe(204);
      expect(await sql`SELECT 1 FROM rate_buckets`).toHaveLength(0);
      await sql`DELETE FROM leash_migrations WHERE version=3`;
      for (const path of ['/ready', '/drain']) {
        const result = await call(path);
        expect(result.status).toBe(503);
        expect(await result.text()).toBe('');
      }
      expect(provider).not.toHaveBeenCalled();
    } finally {
      await sql`DROP SCHEMA IF EXISTS ${sql(schema)} CASCADE`;
      await sql.end();
    }
  },
  20000,
);
