import { isDeepStrictEqual } from 'node:util';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dayMs = 86400000;
const expectedStatuses = { 200: 2, 202: 56, 404: 2, 429: 1 };

function units(value, min = 1) {
  if (!Number.isSafeInteger(value) || value < min) throw Error('Invalid trial units');
  return value;
}

// Match the frozen --mixed-30 workload. Late completions stay in latency samples.
function summarize(record, date, now) {
  const { usage, load, results, competing } = record;
  const at = Date.parse(usage.measuredAt);
  if (
    !Number.isFinite(at) ||
    at > now ||
    new Date(at).toISOString() !== usage.measuredAt ||
    !usage.measuredAt.startsWith(date + 'T')
  )
    throw Error('Invalid trial timestamp');
  if (
    !isDeepStrictEqual(record.statuses, expectedStatuses) ||
    !isDeepStrictEqual(usage.serverStatuses, expectedStatuses)
  )
    throw Error('Unexpected client or server counts');
  if (
    record.providerLatencyMs !== 25 ||
    record.throttleMs !== 3000 ||
    record.proposalMs.samples !== 24 ||
    record.approvalMs.samples !== 2 ||
    load.waves !== 10 ||
    load.waveIntervalMs !== 6000 ||
    load.durationMs !== 60000 ||
    load.proposalMs.samples !== 30 ||
    load.approvalToVerificationMs.samples !== 30 ||
    units(load.completed, 0) > 30 ||
    results.busy.receiptMs.samples !== 30 ||
    results.busy.attempts !== 31 ||
    results.quiet.attempts !== 24 ||
    record.retryDelayMs.samples !== 1 ||
    results.quiet.receiptMs.samples !== 24 ||
    competing.checks !== 10 ||
    competing.deliveries !== 10 ||
    competing.agents !== 0
  )
    throw Error('Unexpected trial workload');
  const latency = load.approvalToVerificationMs;
  if (
    ![latency.p50, latency.p95, latency.max].every(Number.isFinite) ||
    latency.p50 < 0 ||
    latency.p50 > latency.p95 ||
    latency.p95 > latency.max
  )
    throw Error('Invalid latency');
  return {
    date,
    apiRequests: Object.values(record.statuses).reduce((a, b) => a + b, 0),
    simulatedProviderCalls: units(record.providerCalls),
    responseBytes: units(usage.responseBytes),
    workerElapsedMs: units(usage.workerMs),
    schemaGrowthBytes: units(usage.closingBytes) - units(usage.openingBytes),
    run: {
      durationSeconds: 60,
      completed: load.completed,
      errors: 0,
      receiptP95Ms: units(Math.ceil(latency.p95), 0),
      drainMs: units(record.drainMs, 0),
    },
  };
}

export function trialWeek(directory, start, now = Date.now()) {
  const first = Date.parse(start);
  if (
    !Number.isFinite(first) ||
    new Date(first).toISOString().slice(0, 10) !== start ||
    !Number.isFinite(now) ||
    first > now
  )
    throw Error('Expected a UTC start date');
  const daily = [],
    missing = [];
  for (let i = 0; i < 7; i++) {
    const date = new Date(first + i * dayMs).toISOString().slice(0, 10);
    let raw;
    try {
      raw = readFileSync(join(directory, date + '.json'), 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw Error('Unreadable trial for ' + date, { cause: error });
      missing.push(date);
      continue;
    }
    try {
      daily.push(summarize(JSON.parse(raw), date, now));
    } catch {
      throw Error('Invalid local trial for ' + date);
    }
  }
  const completedWeek = !missing.length && first + 7 * dayMs <= now;
  const lateDays = daily.filter((d) => d.run.completed < 30).map((d) => d.date);
  const report = { completedWeek, missing, lateDays, daily };
  if (completedWeek) {
    report.tier = { perMinute: 30, runs: daily.map((d) => d.run) };
    // Project one synthetic run per day. Independent schemas do not share a storage baseline.
    const monthEnd = new Date(first);
    monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
    const monthDays = monthEnd.getUTCDate();
    const projection = { days: monthDays };
    for (const key of [
      'apiRequests',
      'simulatedProviderCalls',
      'responseBytes',
      'workerElapsedMs',
    ]) {
      const sum = daily.reduce((total, d) => units(total + d[key]), 0);
      projection[key] = units(Math.ceil(units(sum * monthDays) / 7));
    }
    report.localProjection = projection;
  }
  return report;
}
