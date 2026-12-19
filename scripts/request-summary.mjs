// Summarize structured completion entries only. Never return log lines or
// request attributes, even when the deployment emits malformed records.
export function requestSummary(input) {
  const times = [];
  let errors = 0,
    rejected = 0,
    ignored = 0;
  for (const line of input.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      ignored++;
      continue;
    }
    if (
      entry?.msg !== 'Request completed' ||
      !Number.isInteger(entry.statusCode) ||
      entry.statusCode < 100 ||
      entry.statusCode > 599 ||
      !Number.isFinite(entry.latencyMs) ||
      entry.latencyMs < 0
    ) {
      ignored++;
      continue;
    }
    if (entry.operation === 'GET /ready' || entry.operation === 'GET /health') continue;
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
