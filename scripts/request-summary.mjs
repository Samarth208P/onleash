// Summarize structured completion entries only. Never return log lines or
// request attributes, even when the deployment emits malformed records.
export function requestSummary(input) {
  const times = [];
  let errors = 0,
    rejected = 0,
    ignored = 0;
  for (const line of input.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const result = completion(line);
    if (!result.entry) {
      ignored++;
      continue;
    }
    if (result.probe) continue;
    const { entry } = result;
    if (entry.statusCode >= 500) errors++;
    else if (entry.statusCode >= 400) rejected++;
    times.push(entry.latencyMs);
  }
  times.sort((a, b) => a - b);
  const percentile = (p) => times[Math.ceil(times.length * p) - 1] ?? null;
  return {
    requests: times.length,
    errors,
    rejected,
    ignored,
    p50_ms: percentile(0.5),
    p95_ms: percentile(0.95),
  };
}

function completion(line) {
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return { invalid: true };
  }
  if (entry?.msg !== 'Request completed') return {};
  if (
    !Number.isInteger(entry.statusCode) ||
    entry.statusCode < 100 ||
    entry.statusCode > 599 ||
    !Number.isFinite(entry.latencyMs) ||
    entry.latencyMs < 0
  )
    return { invalid: true };
  return { entry, probe: entry.operation === 'GET /ready' || entry.operation === 'GET /health' };
}

// Keep only counters for the requested dates. Missing days stay unknown even
// when an operator entered zero in the original report.
export async function reconcileRequestLog(daily, lines) {
  if (!Array.isArray(daily) || daily.length < 7 || daily.length > 31)
    throw Error('Request logs require a daily forecast');
  const counts = new Map(daily.map(({ date }) => [date, { requests: 0, probes: 0 }]));
  let invalid = 0;
  for await (const line of lines) {
    if (!line.trim()) continue;
    const result = completion(line);
    if (result.invalid) invalid++;
    const entry = result.entry;
    if (!entry) continue;
    if (
      !Number.isSafeInteger(entry.time) ||
      entry.time < 0 ||
      entry.time > 8640000000000000 ||
      typeof entry.operation !== 'string' ||
      !entry.operation
    ) {
      invalid++;
      continue;
    }
    const day = counts.get(new Date(entry.time).toISOString().slice(0, 10));
    if (!day) continue;
    if (result.probe) day.probes++;
    else day.requests++;
  }
  const issues = [];
  const readings = daily.map(({ date, api_requests: sample }) => {
    const { requests, probes } = counts.get(date);
    if (!requests && !probes) issues.push({ date, reason: 'missing_log' });
    else {
      if (sample.internal === null) sample.internal = requests;
      else if (sample.internal !== requests) issues.push({ date, reason: 'counter_mismatch' });
      if (sample.cause === 'health_checks' && sample.provider - requests !== probes)
        issues.push({ date, reason: 'probe_mismatch' });
    }
    return { date, requests: requests || probes ? requests : null, probes };
  });
  return { readings, invalid, issues };
}
