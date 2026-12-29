import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { scalingReview } from './scaling.mjs';
import { forecast, reconcile } from './capacity.mjs';

const week = () =>
  JSON.parse(readFileSync(new URL('../docs/capacity.daily.example.json', import.meta.url), 'utf8'));
const cutoff = Date.parse('2026-02-08');

test('forecasts provider consumption, closing storage and signed headroom from one week', () => {
  const input = week();
  input.resources.build_minutes.allowance = 120;
  const report = reconcile(input, cutoff);
  assert.equal(report.reconciled, true);
  assert.deepEqual(report.differences, [
    {
      date: '2026-02-02',
      resource: 'api_requests',
      provider: 100,
      internal: 96,
      delta: 4,
      cause: 'health_checks',
    },
  ]);
  assert.equal(report.resources.api_requests.observed, 700);
  assert.equal(report.resources.database_bytes.projected, 3800);
  assert.equal(report.resources.backup_bytes.projected, 400);
  assert.equal(report.resources.worker_seconds.headroom, 1200);
  assert.equal(report.resources.build_minutes.headroom, -20);
});

test('opposite daily discrepancies and unknown counters cannot silently reconcile', () => {
  const input = week();
  input.daily[2].api_requests.internal = 104;
  const report = reconcile(input, cutoff);
  assert.deepEqual(
    report.differences.map((row) => row.delta),
    [4, -4],
  );
  assert.equal(report.reconciled, false);
  input.daily[2].api_requests.cause = 'reporting_delay';
  assert.equal(reconcile(input, cutoff).reconciled, false);
  delete input.daily[2].api_requests.cause;
  input.daily[2].api_requests.internal = null;
  const missing = reconcile(input, cutoff);
  assert.deepEqual(missing.missingInternal, [{ date: '2026-02-03', resource: 'api_requests' }]);
  assert.equal(missing.reconciled, false);
});

test('rejects invalid dates, incomplete windows and untrusted measurements', () => {
  assert.throws(() => reconcile(week(), cutoff - 1));
  for (const edit of [
    (input) => input.daily.pop(),
    (input) => input.daily.splice(2, 1, input.daily[1]),
    (input) => (input.daily[6].date = '2026-02-08'),
    (input) => (input.periodStart = '2026-02-29'),
    (input) => delete input.daily[0].transfer_bytes,
    (input) => (input.daily[0].api_requests.provider = -1),
    (input) => (input.daily[0].api_requests.internal = 1.2),
    (input) => (input.daily[0].api_requests.cause = 'retries'),
    (input) => (input.daily[1].api_requests.cause = 'private'),
    (input) => delete input.resources.database_bytes.start,
    (input) => (input.daily[0].provider_requests.provider = Number.MAX_SAFE_INTEGER),
  ]) {
    const input = week();
    edit(input);
    assert.throws(() => reconcile(input, cutoff));
  }
});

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

const scaling = () =>
  JSON.parse(readFileSync(new URL('../docs/scaling.example.json', import.meta.url), 'utf8'));

test('a higher passing tier cannot erase a failed repeat at a lower rate', () => {
  const input = scaling();
  input.tiers.push({
    perMinute: 80,
    runs: input.tiers[0].runs.map((run) => ({ ...run, completed: 400 })),
  });
  const result = scalingReview(reconcile(week(), cutoff), input);
  assert.equal(result.measuredLimitPerMinute, 40);
  assert.equal(result.marginPerMinute, 0);
  assert.deepEqual(result.measurements[1].failures, ['throughput', 'latency', 'drain']);
  assert.equal(result.decision, 'review');
});

test('recovery, reconciliation, load and allowance each independently block expansion', () => {
  const input = scaling();
  const readings = week();
  readings.daily[0].api_requests.internal = null;
  readings.resources.worker_seconds.allowance = 2800;
  input.recovery = { restoreSeconds: 3601, dataLossSeconds: 901 };
  input.tiers[0].runs[0].errors = 1;
  const result = scalingReview(reconcile(readings, cutoff), input);
  assert.equal(result.decision, 'hold');
  assert.equal(result.measuredLimitPerMinute, 0);
  assert.deepEqual(result.triggers, [
    'reconcile_usage',
    'restore_time_exceeded',
    'data_loss_exceeded',
    'peak_above_measured_limit',
    'reduce_load',
    'allowance_exhausted',
  ]);
});

test('scaling rejects partial evidence, missing repeats and unordered load tiers', () => {
  const report = reconcile(week(), cutoff);
  assert.throws(() =>
    scalingReview(forecast({ days: 7, periodDays: 28, resources: {} }), scaling()),
  );
  const input = scaling();
  input.tiers.reverse();
  assert.throws(() => scalingReview(report, input));
  input.tiers.reverse();
  input.tiers[0].runs.pop();
  assert.throws(() => scalingReview(report, input));
});
