import { bounded } from './adapters.js';
import { readinessTimeoutMs } from './readiness.js';
import { createResultSigner } from '@onleash/identity';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { assertMigrationReady, connectDatabase, pruneExpired, throttled } from './database.js';
import { runOnce } from './worker.js';
import { deliverOnce } from './outbox.js';
import { createAdapters } from './integrations.js';
import { startBackgroundWorkers } from './background.js';
import { platformWorkflowOptions } from './services/platform-runtime.js';
import { runPlatformJobOnce } from './platform-worker.js';

const config = await loadConfig();
const sql = connectDatabase(config.DATABASE_URL, config.DATABASE_SCHEMA);
const adapters = createAdapters(config, { sql });
const workflows = platformWorkflowOptions(config);
const app = buildApp({
  sql,
  signingKey: config.signingKey,
  setupSecret: config.LEASH_SETUP_SECRET,
  publicUrl: config.PUBLIC_API_URL,
  logger: true,
  chainConfig: config,
  adapters,
  workflows,
});
const signer = createResultSigner(config.signingKey);
let closing = false;
let workers: ReturnType<typeof startBackgroundWorkers> | undefined;
async function close() {
  if (closing) return;
  closing = true;
  // Stop claiming work before draining HTTP requests; retain the pool until both finish.
  const drained = workers?.stop();
  const results = await Promise.allSettled([app.close(), drained]);
  if (results.some((result) => result.status === 'rejected')) {
    app.log.error('HTTP or background shutdown failed');
    process.exitCode = 1;
  }
  await sql.end({ timeout: 5 });
}
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    void close();
  });
try {
  await bounded((signal) => assertMigrationReady(sql, signal), readinessTimeoutMs);
  await app.listen({ host: config.HOST, port: config.PORT });
  if (!closing)
    workers = startBackgroundWorkers(
      {
        checks: () => runOnce(sql, adapters, signer),
        research: () => runPlatformJobOnce(sql, workflows.runtime),
        webhooks: () => deliverOnce(sql),
        maintenance: throttled(60_000, () => pruneExpired(sql)),
      },
      (task) =>
        app.log.error({ task }, 'Background operation failed; durable lease will permit recovery'),
    );
} catch {
  app.log.error(
    'Startup failed; check configuration, database connectivity and migration compatibility',
  );
  await close();
  process.exitCode = 1;
}
