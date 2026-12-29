// Inputs are redacted totals for one observation window. No provider calls.
const required = [
  'api_requests',
  'worker_seconds',
  'build_minutes',
  'database_bytes',
  'backup_bytes',
  'transfer_bytes',
  'provider_requests',
];
const storage = new Set(['database_bytes', 'backup_bytes']);
const causes = new Set(['health_checks', 'retries', 'rounding', 'reporting_delay', 'shared_usage']);
const dayMs = 86_400_000;

function utcDay(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw Error('Expected UTC date');
  const time = Date.parse(date);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date)
    throw Error('Invalid calendar date');
  return time;
}

// Counters are daily increments. Storage readings are closing gauges.
export function reconcile({ periodStart, periodDays, daily, resources }, now = Date.now()) {
  const start = utcDay(periodStart);
  if (!Array.isArray(daily) || daily.length < 7 || daily.length > 31)
    throw Error('Expected at least seven daily readings within a billing period');
  const totals = {};
  const differences = [];
  const missing = [];
  for (const [index, row] of daily.entries()) {
    const date = row?.date;
    const time = utcDay(date);
    if (time !== start + index * dayMs || time + dayMs > now)
      throw Error('Expected consecutive completed days from the billing period start');
    if (Object.keys(row).some((key) => key !== 'date' && !required.includes(key)))
      throw Error('Unexpected daily resource');
    for (const resource of required) {
      const sample = row[resource];
      const { provider, internal, cause } = sample ?? {};
      if (!Number.isSafeInteger(provider) || provider < 0)
        throw Error('Missing or invalid provider units for ' + resource);
      if (internal === null) missing.push({ date, resource });
      else if (!Number.isSafeInteger(internal) || internal < 0)
        throw Error('Invalid internal units for ' + resource);
      if (cause !== undefined && (!causes.has(cause) || internal === null || provider === internal))
        throw Error('Invalid discrepancy cause for ' + resource);
      if (internal !== null && provider !== internal)
        differences.push({
          date,
          resource,
          provider,
          internal,
          delta: provider - internal,
          cause: cause ?? null,
        });
      totals[resource] = storage.has(resource) ? provider : (totals[resource] ?? 0) + provider;
    }
  }
  if (!resources || Object.keys(resources).some((key) => !required.includes(key)))
    throw Error('Invalid resource limits');
  const readings = {};
  for (const key of required) {
    const limit = resources[key];
    if (
      !Number.isSafeInteger(limit?.allowance) ||
      (storage.has(key) && !Number.isSafeInteger(limit.start))
    )
      throw Error('Expected whole-unit limits for ' + key);
    readings[key] = { allowance: limit.allowance, start: limit.start, observed: totals[key] };
  }
  const report = forecast({ days: daily.length, periodDays, resources: readings });
  for (const key of required) {
    const row = report.resources[key];
    row.observed = totals[key];
    row.headroom = readings[key].allowance - row.projected;
  }
  return {
    ...report,
    periodStart,
    periodDays,
    days: daily.length,
    differences,
    missingInternal: missing,
    reconciled:
      !missing.length && differences.every(({ cause }) => cause && cause !== 'reporting_delay'),
  };
}

const nonnegative = (n) => Number.isFinite(n) && n >= 0;
export function forecast({ days, periodDays, resources }) {
  if (
    !Number.isInteger(days) ||
    !Number.isInteger(periodDays) ||
    days < 1 ||
    days > periodDays ||
    periodDays < 28 ||
    periodDays > 31 ||
    !resources ||
    Array.isArray(resources) ||
    typeof resources !== 'object' ||
    Object.keys(resources).some((key) => !required.includes(key))
  )
    throw Error('Invalid observation period or resource names');
  const report = { resources: {}, missing: [], limiting: null, percent: null };
  for (const key of required) {
    const row = resources[key];
    if (row == null) {
      report.missing.push(key);
      continue;
    }
    const { observed, allowance, start } = row;
    if (
      !nonnegative(observed) ||
      !nonnegative(allowance) ||
      allowance === 0 ||
      (storage.has(key) ? !nonnegative(start) : start !== undefined)
    )
      throw Error('Invalid reading for ' + key);
    const projected = Math.ceil(
      storage.has(key)
        ? observed + (Math.max(0, observed - start) * (periodDays - days)) / days
        : (observed * periodDays) / days,
    );
    const percent = Math.ceil((projected * 100) / allowance);
    if (!Number.isSafeInteger(projected) || !Number.isSafeInteger(percent))
      throw Error('Reading exceeds safe range');
    report.resources[key] = { projected, percent, overage: Math.max(0, projected - allowance) };
    if (report.percent === null || percent > report.percent) {
      report.limiting = key;
      report.percent = percent;
    }
  }
  return { ...report, complete: report.missing.length === 0 };
}
