import { authorizedWorkerRequest, runWorkerBatch } from './worker-batch.js';

// Never start a second batch in the same process. Database leases coordinate
// independent processes. No work continues after the response is returned.
let busy = false;

function result(status: number) {
  return new Response(null, { status, headers: { 'cache-control': 'no-store' } });
}

// For the isolated Vercel readiness function only. Never expose the drain route
// through the hosted adapter, even if its deployment mode is changed.
export function handleHostedReadiness(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (
    process.env.ONLEASH_WORKER_MODE !== 'ready' ||
    process.env.ONLEASH_ACTIONS_ENABLED !== 'false' ||
    !process.env.ONLEASH_DATABASE_FINGERPRINT ||
    url.pathname !== '/api/ready'
  )
    return Promise.resolve(result(404));
  url.pathname = '/ready';
  return serve(request, url);
}

export function handleWorkerRequest(request: Request): Promise<Response> {
  return serve(request, new URL(request.url));
}

// A separate deployment from the readiness-only adapter. Only the API can wake it.
export function handleHostedWorker(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (
    process.env.ONLEASH_WORKER_MODE !== 'drain' ||
    !process.env.ONLEASH_DATABASE_FINGERPRINT ||
    !process.env.LEASH_RUNTIME_URL ||
    !process.env.LEASH_RUNTIME_SECRET ||
    !['/api/ready', '/api/drain'].includes(url.pathname)
  )
    return Promise.resolve(result(404));
  url.pathname = url.pathname.slice(4);
  return serve(request, url);
}

async function serve(request: Request, { pathname, search }: URL): Promise<Response> {
  const mode = process.env.ONLEASH_WORKER_MODE;
  if (
    !authorizedWorkerRequest(request) ||
    process.env.LEASH_EXTERNAL_WORKER === 'true' ||
    (mode !== 'ready' && mode !== 'drain') ||
    search ||
    (request.body && !(await emptyBody(request))) ||
    (pathname !== '/ready' && !(mode === 'drain' && pathname === '/drain'))
  )
    return result(404);
  if (busy) return result(409);
  busy = true;
  try {
    // The budget limits new claims. Already leased operations finish normally.
    await runWorkerBatch(pathname === '/ready' ? 'ready' : 'drain', 30_000);
    return result(204);
  } catch {
    // Database and provider failures can include private endpoints.
    return result(503);
  } finally {
    busy = false;
  }
}

// Some serverless adapters represent a zero-byte POST as a stream. Reject
// actual payloads, including chunked bodies without a Content-Length.
async function emptyBody(request: Request) {
  if (!request.body) return true;
  const length = request.headers.get('content-length');
  if (length !== null && length !== '0') return false;
  try {
    const reader = request.body.getReader();
    const { done } = await reader.read();
    if (!done) void reader.cancel().catch(() => {});
    return done;
  } catch {
    return false;
  }
}
