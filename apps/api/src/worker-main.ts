import { writeFile } from 'node:fs/promises';
import { createResultSigner } from '@leash/identity';
import { startBackgroundWorkers } from './background.js';
import { loadConfig } from './config.js';
import { serviceReadiness } from './service-binding.js';
import { connectDatabase, pruneExpired, throttled } from './database.js';
import { createAdapters } from './integrations.js';
import { deliverNotification } from './notifications.js';
import { deliverOnce } from './outbox.js';
import { createWorkerReadiness } from './readiness.js';
import { runOnce } from './worker.js';
import { createPlatformRuntime } from './services/platform-runtime.js';
import { expirePendingActions, runAction } from './services/actions/index.js';
import { runPlatformJobOnce } from './platform-worker.js';

// No ingress, no migration, no HTTP server. Leases retain crash/retry semantics.
try {
  if (process.env.LEASH_EXTERNAL_WORKER === 'true') throw Error('HTTP-only configuration');
  const config = await loadConfig();
  const sql = connectDatabase(config.DATABASE_URL, config.DATABASE_SCHEMA);
  const ready = createWorkerReadiness(serviceReadiness(sql, config, 'worker'));
  try {
    await ready();
  } catch {
    await sql.end({ timeout: 5 });
    throw new Error('Database unavailable');
  }
  const adapters = createAdapters(config, { sql });
  const signer = createResultSigner(config.signingKey);
  const runtime = createPlatformRuntime(config);
  async function heartbeat() {
    if (process.env.LEASH_WORKER_HEARTBEAT !== 'true') return;
    await writeFile('/tmp/leash-worker-ready', String(process.pid));
  }
  try {
    await heartbeat();
  } catch {
    await sql.end({ timeout: 5 });
    throw Error('Worker heartbeat unavailable');
  }
  const prune = throttled(60_000, () => pruneExpired(sql));
  const workers = startBackgroundWorkers(
    {
      checks: () => runOnce(sql, adapters, signer),
      actions: () => runAction(sql),
      expiry: () => expirePendingActions(sql),
      research: () => runPlatformJobOnce(sql, runtime),
      webhooks: () => deliverOnce(sql),
      ...(process.env.ONLEASH_NOTIFICATION_WEBHOOKS
        ? { notifications: () => deliverNotification(sql) }
        : {}),
      maintenance: async () => {
        await heartbeat();
        await prune();
      },
    },
    (task, details) => console.error('Background operation failed:', task, details),
    5000,
    ready,
  );
  console.info('Leash durable worker ready');
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    await workers.stop();
    await sql.end({ timeout: 5 });
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => {
      void close().catch(() => {
        process.exitCode = 1;
      });
    });
} catch {
  console.error('Worker startup failed; check configuration and migration readiness');
  process.exitCode = 1;
}
