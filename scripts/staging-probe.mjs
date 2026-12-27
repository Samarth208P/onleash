import { timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import process from 'node:process';

// One fixed role per bundle. No request input selects an endpoint, role or query.
export function createProbe(role, revision, verify, env = process.env) {
  if (!['api', 'worker'].includes(role)) throw Error('Invalid staging role');
  return async (request, response) => {
    function finish(status, result = {}) {
      response.writeHead(status, {
        'cache-control': 'no-store',
        'content-type': 'application/json',
      });
      response.end(JSON.stringify(result));
    }
    const token = env.STAGING_PROBE_TOKEN;
    if (
      request.method !== 'POST' ||
      env.VERCEL_ENV !== 'preview' ||
      !env.VERCEL_PROJECT_ID ||
      env.VERCEL_PROJECT_ID !== env.STAGING_PROJECT_ID ||
      !token ||
      !/^[a-f0-9]{64}$/.test(token)
    )
      return finish(404);
    const provided = Buffer.from(request.headers.authorization ?? '');
    const expected = Buffer.from('Bearer ' + token);
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected))
      return finish(404);
    const fingerprint = env.STAGING_DATABASE_FINGERPRINT;
    if (
      !fingerprint ||
      !/^[a-f0-9]{64}$/.test(fingerprint) ||
      env.ONLEASH_ACTIONS_ENABLED !== 'false' ||
      env.LEASH_AGENT_SEED ||
      env.ONLEASH_GITHUB_PRIVATE_KEY ||
      env.LEASH_MIGRATION_DATABASE_URL ||
      env.DATABASE_URL_UNPOOLED
    )
      return finish(503);
    try {
      const migrations = await verify(role, fingerprint);
      return finish(200, { role, revision, migrations });
    } catch {
      return finish(503);
    }
  };
}
