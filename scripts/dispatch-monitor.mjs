import console from 'node:console';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { promisify } from 'node:util';
import { createDispatchMonitor } from './dispatch-alerts.mjs';

const run = promisify(execFile);
const snapshot = fileURLToPath(new URL('./dispatch-status.sql', import.meta.url));
const { DISPATCH_ALERT_URL: endpoint, ...databaseEnv } = process.env;
if (!databaseEnv.PGSERVICE?.trim()) throw Error('Configure a read-only PGSERVICE for dispatch');

async function observe() {
  const { stdout } = await run(
    'psql',
    [
      '-X',
      '-w',
      '-qAt',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      "SET default_transaction_read_only = on; SET statement_timeout = '4s'",
      '-f',
      snapshot,
    ],
    { env: databaseEnv, timeout: 5000, maxBuffer: 65536 },
  );
  return JSON.parse(stdout);
}

const poll = createDispatchMonitor(endpoint, observe, globalThis.fetch, console.error);
for (;;) {
  const start = performance.now();
  await poll();
  await sleep(Math.max(0, 10000 - (performance.now() - start)));
}
