import { loadRuntimeConfig } from './config.js';
import { readBounded } from './index.js';
import { createRuntimeService } from './server.js';

/** No listener, polling, background work or database privilege in the function entrypoint. */
export function createHostedRuntime(
  env: NodeJS.ProcessEnv = process.env,
): (request: Request) => Promise<Response> {
  let runtime: ReturnType<typeof createRuntimeService> | undefined;
  return async (request: Request) => {
    try {
      // Retry failed initialization; do not freeze a missing configuration forever.
      runtime ??= createRuntimeService(loadRuntimeConfig(env));
      const result = await runtime({
        path: new URL(request.url).pathname,
        method: request.method,
        authorization: request.headers.get('authorization') ?? '',
        readBody: async () =>
          JSON.parse(await readBounded(new Response(request.body), 8192)) as unknown,
        signal: request.signal,
      });
      return Response.json(result.data, {
        status: result.status,
        headers: { 'cache-control': 'no-store' },
      });
    } catch {
      return Response.json(
        { error: 'Managed runtime unavailable; operator setup required' },
        { status: 503, headers: { 'cache-control': 'no-store' } },
      );
    }
  };
}

// Vercel's documented Web Request signature keeps the raw stream available for the 8 KiB bound.
export default { fetch: createHostedRuntime() };
