import type { IncomingMessage, ServerResponse } from 'node:http';
import { vercelIngress } from '@leash/shared/ingress';
import { bounded } from './adapters.js';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { registerHostedWorker } from './hosted-worker.js';
import { serviceReadiness } from './service-binding.js';
import { connectDatabase } from './database.js';
import { createAdapters } from './integrations.js';
import { readinessTimeoutMs } from './readiness.js';
import { platformWorkflowOptions } from './services/platform-runtime.js';

/** HTTP only. Durable polling belongs to the worker process, never a frozen function. */
export async function createHostedApp() {
  const config = await loadConfig();
  const ingress = vercelIngress();
  const sql = connectDatabase(config.DATABASE_URL, config.DATABASE_SCHEMA);
  const databaseReady = serviceReadiness(sql, config, 'api');
  const workflows = platformWorkflowOptions(config);
  const app = buildApp({
    databaseReady,
    ingress,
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
    chainConfig: config,
    workflows,
    adapters: createAdapters(config, { sql }),
    logger: true,
  });
  app.addHook('onClose', async () => {
    await sql.end({ timeout: 5 });
  });
  try {
    registerHostedWorker(app, workflows.runtime);
    await bounded(databaseReady, readinessTimeoutMs);
    await app.ready();
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}

let instance: ReturnType<typeof createHostedApp> | undefined;
export default async function handler(request: IncomingMessage, response: ServerResponse) {
  // Share initialization across concurrent requests; allow recovery after a failed cold start.
  instance ??= createHostedApp().catch((error: unknown) => {
    instance = undefined;
    throw error;
  });
  try {
    const app = await instance;
    app.server.emit('request', request, response);
  } catch {
    response.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    response.end(
      JSON.stringify({ error: { code: 'unavailable', message: 'API startup unavailable' } }),
    );
  }
}
