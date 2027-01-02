import { timingSafeEqual } from 'node:crypto';
import { createResultSigner } from '@leash/identity';
import { loadConfig } from './config.js';
import { serviceReadiness } from './service-binding.js';
import { connectDatabase, pruneExpired, sha256 } from './database.js';
import { createAdapters } from './integrations.js';
import { deliverNotification } from './notifications.js';
import { deliverOnce } from './outbox.js';
import { runPlatformJobOnce } from './platform-worker.js';
import { createWorkerReadiness } from './readiness.js';
import { expirePendingActions, runAction } from './services/actions/index.js';
import { createPlatformRuntime } from './services/platform-runtime.js';
import { runOnce } from './worker.js';

export function authorizedWorkerRequest(request: Request) {
  const secret = process.env.LEASH_WORKER_SECRET;
  return (
    request.method === 'POST' &&
    !!secret &&
    secret.length >= 32 &&
    timingSafeEqual(
      Buffer.from(sha256(request.headers.get('authorization') ?? '')),
      Buffer.from(sha256('Bearer ' + secret)),
    )
  );
}

export async function runWorkerBatch(mode: 'ready' | 'drain', budgetMs: number) {
  const deadline = Date.now() + budgetMs;
  const config = await loadConfig();
  const sql = connectDatabase(config.DATABASE_URL, config.DATABASE_SCHEMA);
  const ready = createWorkerReadiness(serviceReadiness(sql, config, 'worker'));
  try {
    await ready();
    if (mode === 'ready') return;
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
        runPlatformJobOnce(sql, runtime, (delay) => deferred.push(Date.now() + delay)),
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
