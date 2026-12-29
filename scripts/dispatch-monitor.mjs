import console from 'node:console';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const snapshot = fileURLToPath(new URL('./queue-status.sql', import.meta.url));
const { DISPATCH_ALERT_URL: endpoint, ...databaseEnv } = process.env;

function destination(value) {
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash)
    throw Error('Configure DISPATCH_ALERT_URL with a private HTTPS receiver');
  return url;
}

async function observe() {
  const { stdout } = await run('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-f', snapshot], {
    env: databaseEnv,
    timeout: 5000,
    maxBuffer: 65536,
  });
  const { dispatch_warning, stalled } = JSON.parse(stdout).actions;
  if (typeof dispatch_warning !== 'boolean' || typeof stalled !== 'boolean')
    throw Error('Invalid dispatch snapshot');
  return stalled ? 'stalled' : dispatch_warning ? 'warning' : 'healthy';
}

async function deliver(url, status) {
  const response = await globalThis.fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal: globalThis.AbortSignal.timeout(5000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      service: 'onleash-dispatch',
      status,
      observed_at: new Date().toISOString(),
    }),
  });
  await response.body?.cancel();
  if (!response.ok) throw Error('Alert rejected');
}

const receiver = destination(endpoint);
let acknowledged = 'healthy';
let retry = false;
for (;;) {
  const start = performance.now();
  const status = await observe().catch(() => {
    console.error('Dispatch snapshot unavailable');
    return 'unknown';
  });
  // A timeout may have occurred after delivery. Resend the latest state until acknowledged.
  if (status !== acknowledged || retry) {
    try {
      await deliver(receiver, status);
      acknowledged = status;
      retry = false;
    } catch {
      console.error('Dispatch notification failed');
      retry = true;
    }
  }
  await sleep(Math.max(0, 10000 - (performance.now() - start)));
}
