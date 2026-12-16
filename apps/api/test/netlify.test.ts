import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { it, expect, vi } from 'vitest';
import { connectDatabase, migrate } from '../src/database.js';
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
      await drainQueues(
        new Request('https://api.example', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + secret },
        }),
      );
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
