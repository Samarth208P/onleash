import { bounded } from './adapters.js';
import { createWorkerReadiness, readinessTimeoutMs } from './readiness.js';
import { createResultSigner } from '@leash/identity';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { serviceReadiness } from './service-binding.js';
import { connectDatabase, pruneExpired, throttled } from './database.js';
import { runOnce } from './worker.js';
import { deliverOnce } from './outbox.js';
import { createAdapters } from './integrations.js';
import { startBackgroundWorkers } from './background.js';
import { platformWorkflowOptions } from './services/platform-runtime.js';
import { expirePendingActions, runAction } from './services/actions/index.js';
import { runPlatformJobOnce } from './platform-worker.js';

const config = await loadConfig();
const sql = connectDatabase(config.DATABASE_URL, config.DATABASE_SCHEMA);
const databaseReady = serviceReadiness(sql, config, 'api');
const adapters = createAdapters(config, { sql });
const workflows = platformWorkflowOptions(config);
const app = buildApp({
  databaseReady,
  sql,
  githubLogin:
    config.GITHUB_LOGIN_CLIENT_ID && config.GITHUB_LOGIN_CLIENT_SECRET
      ? {
          webOrigin: config.GITHUB_LOGIN_WEB_ORIGIN,
          clientId: config.GITHUB_LOGIN_CLIENT_ID,
          clientSecret: config.GITHUB_LOGIN_CLIENT_SECRET,
        }
      : undefined,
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
  await bounded(databaseReady, readinessTimeoutMs);
  await app.listen({ host: config.HOST, port: config.PORT });
  if (!closing && process.env.LEASH_EXTERNAL_WORKER !== 'true')
    workers = startBackgroundWorkers(
      {
        checks: () => runOnce(sql, adapters, signer),
        actions: () => runAction(sql),
        expiry: () => expirePendingActions(sql),
        research: () => runPlatformJobOnce(sql, workflows.runtime),
        webhooks: () => deliverOnce(sql),
        maintenance: throttled(60_000, () => pruneExpired(sql)),
      },
      (task, details) =>
        app.log.error(
          { task, ...details },
          'Background operation failed; durable lease will permit recovery',
        ),
      500,
      createWorkerReadiness(databaseReady),
    );
} catch {
  app.log.error(
    'Startup failed; check configuration, database connectivity and migration compatibility',
  );
  await close();
  process.exitCode = 1;
}
