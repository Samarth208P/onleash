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
