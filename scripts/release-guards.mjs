// Return only the category. Never print source lines or matched values.
const patterns = [
  ['GitHub token', /\b(?:gh[pousr]_[a-zA-Z0-9]{36,}|github_pat_[a-zA-Z0-9_]{80,})\b/],
  ['private key', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----\s+[a-zA-Z0-9+/=]{32,}/],
  [
    'credential assignment',
    /^[ \t]*(?:export\s+)?(?:ONLEASH|LEASH|GITHUB|SUPABASE)_[A-Z0-9_]*(?:SECRET|TOKEN|PRIVATE_KEY|SEED|PASSWORD)[ \t]*=[ \t]*["']?[a-zA-Z0-9_+/=-]{24,}/m,
  ],
];

export function findCredential(text) {
  return patterns.find(([, regex]) => regex.test(text))?.[0];
}

function instant(input) {
  const time = Date.parse(input);
  if (
    typeof input !== 'string' ||
    !Number.isFinite(time) ||
    new Date(time).toISOString().replace('.000Z', 'Z') !== input
  )
    throw Error('Expected a valid canonical UTC instant');
  return time;
}

export function checkExceptions(records, now = Date.now()) {
  if (!Array.isArray(records)) throw Error('Expected an exception list');
  for (const [index, item] of records.entries()) {
    const fields = [
      'package',
      'versions',
      'advisory',
      'exposure',
      'mitigation',
      'owner',
      'approver',
    ];
    if (
      !fields.every((key) => typeof item?.[key] === 'string' && item[key].trim()) ||
      item.owner.trim().toLowerCase() === item.approver.trim().toLowerCase() ||
      !Number.isSafeInteger(item.issue) ||
      item.issue < 1 ||
      item.fixAvailable !== false
    )
      throw Error('Missing review or available fix at exception ' + (index + 1));
    const start = instant(item.approved),
      end = instant(item.expires);
    if (start > now || end <= now || end - start > 14 * 86400000)
      throw Error('Invalid or expired review at exception ' + (index + 1));
  }
}
