import { z } from 'zod';

// A flow stores a destination tag, never a caller-provided URL.
export function destinationTag(value: unknown) {
  if (value === 'organizations' || value === 'settings') return value;
  const match = typeof value === 'string' && /^(session|event)=([^&]+)$/.exec(value);
  return match && z.string().uuid().safeParse(match[2]).success ? match[0] : '';
}
export class RegistrationClosed extends Error {}
export const registrationNotice =
  'Registration is closed. Existing accounts can still sign in and manage access.';

export function signInDestination(
  value: unknown,
  status?: 'unavailable' | 'failed' | 'cancelled' | 'closed',
) {
  const tag = destinationTag(value);
  const notice = status ? 'signin=' + status : '';
  if (tag === 'organizations')
    return '/platform/organizations' + (notice ? '?' + notice : '') + '#organization-access';
  if (tag === 'settings') return '/platform' + (notice ? '?' + notice : '') + '#settings';
  if (tag) return '/platform/connect?' + tag + (notice ? '&' + notice : '');
  return '/platform' + (notice ? '?' + notice : '');
}
