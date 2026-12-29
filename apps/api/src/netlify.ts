import { timingSafeEqual } from 'node:crypto';
import { createResultSigner } from '@leash/identity';
import { loadConfig } from './config.js';
import { serviceReadiness } from './service-binding.js';
import { connectDatabase, pruneExpired, sha256 } from './database.js';
import { createHostedApp } from './hosted.js';
import { createAdapters } from './integrations.js';
import { deliverNotification } from './notifications.js';
import { deliverOnce } from './outbox.js';
import { runPlatformJobOnce } from './platform-worker.js';
import { createWorkerReadiness } from './readiness.js';
import { expirePendingActions, runAction } from './services/actions/index.js';
import { createPlatformRuntime } from './services/platform-runtime.js';
import { runOnce } from './worker.js';

let instance: ReturnType<typeof createHostedApp> | undefined;
export async function handleRequest(request: Request, ip: string): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method;
  if (method !== 'GET' && method !== 'POST' && method !== 'OPTIONS' && method !== 'HEAD')
    return new Response(null, { status: 405 });
  let payload: Buffer | undefined;
  if (request.body) {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.length;
        if (size > 32768) {
          await reader.cancel().catch(() => {});
          return new Response(null, { status: 413 });
        }
        chunks.push(chunk.value);
      }
    } catch {
      return new Response(null, { status: 400 });
    }
    payload = Buffer.concat(chunks);
  }
  instance ??= createHostedApp().catch((error: unknown) => {
    instance = undefined;
    throw error;
  });
  try {
    const app = await instance;
    const headers = Object.fromEntries(request.headers.entries());
    delete headers['content-length'];
    delete headers['transfer-encoding'];
    const result = await app.inject({
      method,
      url: url.pathname + url.search,
      headers,
      remoteAddress: ip,
      ...(payload ? { payload } : {}),
    });
    const outgoing = new Headers();
    for (const [key, value] of Object.entries(result.headers)) {
      if (
        value === undefined ||
        ['connection', 'content-length', 'transfer-encoding', 'keep-alive'].includes(key)
      )
        continue;
      for (const item of Array.isArray(value) ? value : [value]) outgoing.append(key, String(item));
    }
    outgoing.set('cache-control', 'no-store');
    if (
      method === 'POST' &&
      result.statusCode < 300 &&
      (result.statusCode === 202 || /\/(jobs|approve|decision|consent|refresh)$/.test(url.pathname))
    ) {
      // The transaction is committed already. Scheduled recovery handles an unavailable queue.
      await wakeWorker().catch(() => console.warn('Worker wake failed'));
    }
    return new Response(
      method === 'HEAD' || [204, 205, 304].includes(result.statusCode) ? null : result.body,
      { status: result.statusCode, headers: outgoing },
    );
  } catch {
    return Response.json(
      { error: { code: 'unavailable', message: 'API unavailable' } },
      { status: 503, headers: { 'cache-control': 'no-store' } },
    );
  }
}

export async function wakeWorker() {
  const secret = process.env.LEASH_WORKER_SECRET;
  const origin = process.env.PUBLIC_API_URL;
  if (!secret || secret.length < 32 || !origin || new URL(origin).protocol !== 'https:')
    throw Error('Worker configuration incomplete');
  const response = await fetch(new URL('/.netlify/functions/drain-background', origin), {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(2500),
    headers: { authorization: 'Bearer ' + secret },
  });
  if (response.status !== 202) throw Error('Worker wake failed');
}

export async function drainQueues(request: Request) {
  const secret = process.env.LEASH_WORKER_SECRET;
  if (
    request.method !== 'POST' ||
    !secret ||
    secret.length < 32 ||
    !timingSafeEqual(
      Buffer.from(sha256(request.headers.get('authorization') ?? '')),
      Buffer.from(sha256('Bearer ' + secret)),
    )
  )
    return;
  const deadline = Date.now() + 120000;
  const config = await loadConfig();
  const sql = connectDatabase(config.DATABASE_URL, config.DATABASE_SCHEMA);
  const ready = createWorkerReadiness(serviceReadiness(sql, config, 'worker'));
  try {
    await ready();
    const adapters = createAdapters(config, { sql });
    const signer = createResultSigner(config.signingKey);
    const runtime = createPlatformRuntime(config);
    const deferred: number[] = [];
    let failed = false;
    for (let round = 0; round < 5 && Date.now() < deadline; round++) {
      await ready();
      if (Date.now() >= deadline) break;
      const results = await Promise.allSettled([
        runAction(sql, (delay) => deferred.push(Date.now() + delay)),
        runPlatformJobOnce(sql, runtime),
        runOnce(sql, adapters, signer),
        deliverOnce(sql),
        deliverNotification(sql),
      ]);
      if (results.some((result) => result.status === 'rejected')) failed = true;
      if (!results.some((result) => result.status === 'fulfilled' && result.value)) {
        // Only wait for retries scheduled by this drain. The database owns the lease.
        const next = deferred.sort((a, b) => a - b).shift();
        if (next === undefined || next >= deadline || round === 4) break;
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, next - Date.now())));
      }
    }
    await ready();
    await expirePendingActions(sql);
    await ready();
    await pruneExpired(sql);
    if (failed) throw Error('Queue processing failed');
  } finally {
    await sql.end({ timeout: 5 });
  }
}
