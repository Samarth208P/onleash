import { createResultSigner } from '@leash/identity';
import { bounded } from './adapters.js';
import { startBackgroundWorkers } from './background.js';
import { loadConfig } from './config.js';
import { assertMigrationReady, connectDatabase, pruneExpired, throttled } from './database.js';
import { createAdapters } from './integrations.js';
import { deliverOnce } from './outbox.js';
import { readinessTimeoutMs } from './readiness.js';
import { runOnce } from './worker.js';
import { createPlatformRuntime } from './services/platform-runtime.js';
import { runAction } from './services/actions/index.js';
import { runPlatformJobOnce } from './platform-worker.js';

// No ingress, no migration, no HTTP server. Leases retain crash/retry semantics.
try {
  const config = await loadConfig();
  const sql = connectDatabase(config.DATABASE_URL, config.DATABASE_SCHEMA);
  try {
    await bounded((signal) => assertMigrationReady(sql, signal), readinessTimeoutMs);
  } catch {
    await sql.end({ timeout: 5 });
    throw new Error('Database unavailable');
  }
  const adapters = createAdapters(config, { sql });
  const signer = createResultSigner(config.signingKey);
  const runtime = createPlatformRuntime(config);
  const workers = startBackgroundWorkers(
    {
      checks: () => runOnce(sql, adapters, signer),
      actions: () => runAction(sql),
      research: () => runPlatformJobOnce(sql, runtime),
      webhooks: () => deliverOnce(sql),
      maintenance: throttled(60_000, () => pruneExpired(sql)),
    },
    (task) => console.error('Background operation failed:', task),
    5000,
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
