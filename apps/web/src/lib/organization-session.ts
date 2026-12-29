import { apiFetch } from './api-fetch';
import { cookies } from 'next/headers';

const sessionCookie = 'leash-organization-session';
const legacyCookies = [
  { name: 'leash-platform-org', path: '/platform' },
  { name: 'onleash-org', path: '/dashboard' },
];
const options = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
};

export async function organizationCredential() {
  const jar = await cookies();
  return (
    jar.get(sessionCookie)?.value ||
    legacyCookies.map(({ name }) => jar.get(name)?.value).find(Boolean)
  );
}

export async function saveOrganizationSession(token: string) {
  const jar = await cookies();
  jar.set(sessionCookie, token, { ...options, maxAge: 3600 });
  for (const legacy of legacyCookies)
    jar.set(legacy.name, '', { ...options, path: legacy.path, maxAge: 0 });
}

/** End every visible session before clearing both workspaces, including pre-upgrade cookies. */
export async function endOrganizationSession() {
  const jar = await cookies();
  const tokens = new Set(
    [sessionCookie, ...legacyCookies.map(({ name }) => name)]
      .map((name) => jar.get(name)?.value)
      .filter((token): token is string => Boolean(token)),
  );
  await Promise.allSettled(
    [...tokens].map((token) =>
      apiFetch('/v1/platform/organization/logout', {
        method: 'POST',
        signal: AbortSignal.timeout(12000),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: '{}',
      }),
    ),
  );
  jar.set(sessionCookie, '', { ...options, maxAge: 0 });
  for (const legacy of legacyCookies)
    jar.set(legacy.name, '', { ...options, path: legacy.path, maxAge: 0 });
}
