import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { it, expect, vi } from 'vitest';
import { connectDatabase, migrate, sha256 } from '../src/database.js';
import * as actions from '../src/services/actions/index.js';
import * as checks from '../src/worker.js';
import * as hosted from '../src/hosted.js';
import { drainQueues, handleRequest, wakeWorker } from '../src/netlify.js';

it('only sends a wake to the configured HTTPS origin and skips unauthenticated drains', async () => {
  const secret = 's'.repeat(40);
  const fetch = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal('fetch', fetch);
  vi.stubEnv('PUBLIC_API_URL', 'https://api.example');
  vi.stubEnv('LEASH_WORKER_SECRET', secret);
  vi.stubEnv('DATABASE_URL', '');
  try {
    await wakeWorker();
    expect(fetch).toHaveBeenCalledWith(
      new URL('https://api.example/.netlify/functions/drain-background'),
      expect.objectContaining({
        method: 'POST',
        headers: { authorization: 'Bearer ' + secret },
        redirect: 'error',
      }),
    );
    await drainQueues(new Request('https://api.example', { method: 'POST' }));
    vi.stubEnv('PUBLIC_API_URL', 'http://api.example');
    await expect(wakeWorker()).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
const url = process.env.TEST_DATABASE_URL;
it.skipIf(!url)(
  'serves the HTTP boundary and exits on empty queues',
  async () => {
    const schema = 'test_' + randomUUID().replaceAll('-', '');
    const admin = connectDatabase(url!),
      sql = connectDatabase(url!, schema);
    const secret = 'x'.repeat(40);
    let app: Awaited<ReturnType<typeof hosted.createHostedApp>> | undefined;
    try {
      await admin`CREATE SCHEMA ${admin(schema)}`;
      await migrate(sql);
      vi.stubEnv('DATABASE_URL', url!);
      vi.stubEnv('DATABASE_SCHEMA', schema);
      vi.stubEnv('LEASH_SIGNING_KEY_FILE', '');
      vi.stubEnv(
        'LEASH_SIGNING_KEY',
        generateKeyPairSync('ed25519')
          .privateKey.export({ format: 'pem', type: 'pkcs8' })
          .toString(),
      );
      vi.stubEnv('LEASH_SETUP_SECRET', 's'.repeat(32));
      vi.stubEnv('LEASH_WORKER_SECRET', secret);
      app = await hosted.createHostedApp();
      vi.spyOn(hosted, 'createHostedApp').mockResolvedValue(app);
      for (const [path, status] of [
        ['/ready', 200],
        ['/v1/platform/agents', 401],
      ] as const) {
        const result = await handleRequest(new Request('https://api.example' + path), '127.0.0.1');
        expect(result.status).toBe(status);
        expect(result.headers.get('cache-control')).toBe('no-store');
      }
      const path = 'https://api.example/v1/platform/auth/passkeys/login/start';
      const oversized = await handleRequest(
        new Request(path, { method: 'POST', body: 'x'.repeat(32769) }),
        '127.0.0.1',
      );
      expect(oversized.status).toBe(413);
      const response = await handleRequest(
        new Request(path, { method: 'POST', headers: { 'x-forwarded-for': '192.0.2.17' } }),
        '192.0.2.5',
      );
      expect(response.status).toBe(200);
      const buckets = await sql`SELECT subject FROM rate_buckets WHERE subject LIKE 'auth:start:%'`;
      expect(buckets.map((b) => b.subject)).toEqual(['auth:start:' + sha256('192.0.2.5')]);
      await drainQueues(
        new Request('https://api.example', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + secret },
        }),
      );
      const request = new Request('https://api.example', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + secret },
      });
      const run = vi
        .spyOn(actions, 'runAction')
        .mockImplementationOnce(async (_db, defer) => {
          defer?.(20);
          return true;
        })
        .mockResolvedValue(false);
      const check = vi.spyOn(checks, 'runOnce').mockRejectedValueOnce(Error('isolated failure'));
      await expect(drainQueues(request)).rejects.toThrow('Queue processing failed');
      // The first failure is surfaced after other work and the deferred wake are handled.
      expect(run).toHaveBeenCalledTimes(3);
      expect(check).toHaveBeenCalledTimes(3);
      run.mockClear().mockImplementationOnce(async (_db, defer) => {
        defer?.(300000);
        return true;
      });
      await drainQueues(request);
      expect(run).toHaveBeenCalledTimes(2);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      await app?.close();
      await sql.end();
      await admin`DROP SCHEMA IF EXISTS ${admin(schema)} CASCADE`;
      await admin.end();
    }
  },
  30000,
);
