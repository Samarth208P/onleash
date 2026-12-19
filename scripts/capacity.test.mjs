import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { forecast } from './capacity.mjs';

test('projects monthly counters and storage growth without treating unknowns as free capacity', () => {
  const result = forecast({
    days: 7,
    periodDays: 30,
    resources: {
      api_requests: { observed: 700, allowance: 6000 },
      database_bytes: { start: 1000, observed: 1700, allowance: 4000 },
      transfer_bytes: { observed: 0, allowance: 100 },
      worker_seconds: { observed: 7, allowance: 20 },
    },
  });
  assert.deepEqual(result.resources.api_requests, { projected: 3000, percent: 50, overage: 0 });
  assert.deepEqual(result.resources.database_bytes, { projected: 4000, percent: 100, overage: 0 });
  assert.equal(result.resources.transfer_bytes.projected, 0);
  assert.equal(result.resources.worker_seconds.overage, 10);
  assert.equal(result.limiting, 'worker_seconds');
  assert.equal(result.percent, 150);
  assert.ok(result.missing.includes('build_minutes'));
  assert.equal(result.complete, false);
  assert.equal(forecast({ days: 1, periodDays: 31, resources: {} }).percent, null);
});
test('rejects mislabeled periods and incomplete gauges', () => {
  const input = { days: 7, periodDays: 31, resources: {} };
  for (const patch of [
    { days: 0 },
    { days: 32 },
    { periodDays: 10 },
    { resources: { database_bytes: { observed: 2, allowance: 1 } } },
    { resources: { api_requests: { observed: -1, allowance: 2 } } },
    { resources: { api_requests: { observed: 1, allowance: 0 } } },
    { resources: { unexpected: { observed: 1, allowance: 2 } } },
  ])
    assert.throws(() => forecast({ ...input, ...patch }));
});

test('projects the complete example and never extrapolates declining storage below current usage', () => {
  const readings = JSON.parse(
    readFileSync(new URL('../docs/capacity.example.json', import.meta.url), 'utf8'),
  );
  const report = forecast(readings);
  assert.equal(report.complete, true);
  assert.equal(report.percent, 75);
  assert.equal(report.limiting, 'worker_seconds');
  assert.equal(report.resources.backup_bytes.projected, 400);
});
