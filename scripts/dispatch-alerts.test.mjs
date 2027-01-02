import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { createDispatchMonitor } from './dispatch-alerts.mjs';

const receiver = 'https://alerts.example.test/private';
const healthy = { dispatch_warning: false, stalled: false };
const warning = { dispatch_warning: true, stalled: false };
const stalled = { dispatch_warning: true, stalled: true };

test('refuses to poll a default database when the monitor service is missing', () => {
  const script = fileURLToPath(new URL('./dispatch-monitor.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script], {
    env: { PGSERVICE: ' ', DISPATCH_ALERT_URL: receiver },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Configure a read-only PGSERVICE/);
  assert.ok(!result.stderr.includes(receiver));
});

function fixture() {
  const requests = [];
  const errors = [];
  let snapshot;
  let result;
  const poll = createDispatchMonitor(
    receiver,
    () => snapshot,
    async (url, options) => {
      requests.push({ url: url.href, ...options });
      if (result === 'timeout') throw Error(receiver);
      return new globalThis.Response(null, { status: result });
    },
    (message) => errors.push(message),
  );
  return {
    requests,
    errors,
    statuses: () => requests.map((request) => JSON.parse(request.body).status),
    sample(value, outcome = 204) {
      snapshot = value;
      result = outcome;
      return poll();
    },
  };
}

test('alerts on transitions without exposing queue contents or following redirects', async () => {
  const f = fixture();
  for (const state of [healthy, warning, warning, stalled, stalled, healthy])
    await f.sample({ ...state, private: 'not for delivery' });
  assert.deepEqual(f.statuses(), ['warning', 'stalled', 'healthy']);
  assert.deepEqual(f.errors, []);
  for (const request of f.requests) {
    assert.equal(request.url, receiver);
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    const body = JSON.parse(request.body);
    assert.deepEqual(body, {
      service: 'onleash-dispatch',
      status: body.status,
      observed_at: new Date(body.observed_at).toISOString(),
    });
  }
});

test('retries the latest state even if a warning cleared after a lost acknowledgement', async () => {
  const f = fixture();
  await f.sample(warning, 'timeout');
  await f.sample(healthy);
  await f.sample(warning, 503);
  await f.sample(warning);
  await f.sample({ stalled: 'false' });
  await f.sample(healthy);
  assert.deepEqual(f.statuses(), [
    'warning',
    'healthy',
    'warning',
    'warning',
    'unknown',
    'healthy',
  ]);
  assert.deepEqual(f.errors, [
    'Dispatch notification failed',
    'Dispatch notification failed',
    'Dispatch snapshot unavailable',
  ]);
});

test('rejects invalid destinations before polling', () => {
  for (const url of [
    undefined,
    'http://example.test',
    'https://user@example.test',
    receiver + '#id',
  ])
    assert.throws(() => createDispatchMonitor(url), /private HTTPS receiver/);
});
