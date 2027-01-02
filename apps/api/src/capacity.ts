import { ApiError } from './errors.js';

// A blank setting leaves local, unmetered installations available.
export function capacity(raw = process.env.ONLEASH_CAPACITY_PERCENT) {
  const value = raw?.trim();
  if (!value) return 'unmeasured';
  if (!/^\d+(?:\.\d+)?$/.test(value)) return 'limited';
  const percent = Number(value);
  if (percent >= 90) return 'limited';
  if (percent >= 75) return 'reduced';
  if (percent >= 50) return 'review';
  return 'normal';
}

// Keep local development usable. A hosted rollout needs an explicit opt-in
// after review, even when there is ample capacity.
export function registrationOpen(env = process.env) {
  const setting = env.ONLEASH_REGISTRATION_OPEN;
  if (setting !== undefined) return setting === 'true';
  return !(env.VERCEL || env.NETLIFY || env.ONLEASH_DATABASE_FINGERPRINT);
}

export function admit(kind: 'registration' | 'research' | 'action') {
  if (kind === 'registration' && !registrationOpen())
    throw new ApiError(
      503,
      'registration_closed',
      'Registration is closed. Existing accounts can still sign in.',
    );
  const state = capacity();
  if (state === 'limited' || (state === 'reduced' && kind === 'research'))
    throw new ApiError(
      503,
      'capacity_limited',
      'New work is temporarily paused. Try again later. Existing access and revocation remain available.',
    );
}
