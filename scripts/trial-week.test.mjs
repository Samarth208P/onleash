import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { trialWeek } from './trial-week.mjs';
import { scalingReview } from './scaling.mjs';

const start = '2028-02-01';
const cutoff = Date.parse('2028-02-08');

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'onleash-trial-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function save(day, change = () => {}) {
    const date = '2028-02-0' + day;
    const statuses = { 200: 2, 202: 56, 404: 2, 429: 1 };
    const sample = {
      statuses,
      usage: {
        serverStatuses: { ...statuses },
        measuredAt: date + 'T01:00:00.000Z',
        openingBytes: 100,
        closingBytes: 120,
        workerMs: 66000,
        responseBytes: 1000,
      },
      providerLatencyMs: 25,
      throttleMs: 3000,
      providerCalls: 115,
      proposalMs: { samples: 24 },
      approvalMs: { samples: 2 },
      retryDelayMs: { samples: 1 },
      load: {
        waves: 10,
        waveIntervalMs: 6000,
        durationMs: 60000,
        proposalMs: { samples: 30 },
        completed: 30,
        approvalToVerificationMs: { samples: 30, p50: 300, p95: 700.1, max: 800 },
      },
      results: {
        busy: { attempts: 31, receiptMs: { samples: 30 } },
        quiet: { attempts: 24, receiptMs: { samples: 24 } },
      },
      competing: { checks: 10, deliveries: 10, agents: 0 },
      drainMs: 1400,
    };
    change(sample);
    writeFileSync(join(dir, date + '.json'), JSON.stringify(sample));
  }
  for (let i = 1; i <= 6; i++) save(i);
  return { save, read: (now = cutoff) => trialWeek(dir, start, now) };
}

test('waits for all seven UTC days to close, then projects only synthetic counters', (t) => {
  const { save, read } = fixture(t);
  assert.deepEqual(read().missing, ['2028-02-07']);
  assert.equal(read().tier, undefined);
  save(7);
  assert.equal(read(cutoff - 1).localProjection, undefined);
  const report = read();
  assert.equal(report.completedWeek, true);
  assert.equal(report.daily[0].schemaGrowthBytes, 20);
  assert.equal(report.tier.runs[0].receiptP95Ms, 701);
  assert.deepEqual(report.localProjection, {
    days: 29,
    apiRequests: 1769,
    responseBytes: 29000,
    simulatedProviderCalls: 3335,
    workerElapsedMs: 1914000,
  });
});

test('keeps a late completion in the tier so a missed target holds scaling', (t) => {
  const { save, read } = fixture(t);
  save(7, (r) => {
    r.load.completed = 29;
  });
  const report = read();
  assert.deepEqual(report.lateDays, ['2028-02-07']);
  const review = scalingReview(
    { complete: true, reconciled: true, resources: {}, percent: 0 },
    {
      tiers: [report.tier],
      peakPerMinute: 30,
      objectives: {
        durationSeconds: 60,
        receiptP95Ms: 1000,
        drainMs: 2000,
        restoreSeconds: 10,
        dataLossSeconds: 0,
      },
      recovery: { restoreSeconds: 1, dataLossSeconds: 0 },
    },
  );
  assert.equal(review.decision, 'hold');
  assert.deepEqual(review.measurements[0].failures, ['throughput']);
});

test('rejects mismatched dates, workloads, HTTP counts and invalid units without echoing input', (t) => {
  const { save, read } = fixture(t);
  for (const change of [
    (r) => {
      r.usage.measuredAt = '2028-02-06T01:00:00.000Z';
    },
    (r) => {
      r.load.completed = 31;
    },
    (r) => {
      r.usage.serverStatuses[202]--;
    },
    (r) => {
      r.usage.serverStatuses[500] = r.statuses[500] = 1;
    },
    (r) => {
      r.results.quiet.attempts++;
    },
    (r) => {
      r.load.approvalToVerificationMs.p95 = 900;
    },
    (r) => {
      r.usage.responseBytes = 'sensitive';
    },
  ]) {
    save(7, change);
    assert.throws(() => read(), { message: 'Invalid local trial for 2028-02-07' });
  }
});
