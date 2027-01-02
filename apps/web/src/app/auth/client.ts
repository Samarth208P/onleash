import { cookies, headers } from 'next/headers';
import { apiFetch } from '../../lib/api-fetch';
import { z } from 'zod';
import { RegistrationClosed } from './destination';

export const flowCookie = 'leash-github-flow';
const options = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
};
export const flowOptions = { ...options, path: '/auth/github/callback', maxAge: 300 };
const ownerCookie = 'leash-platform-owner';
export async function saveSession(data: unknown) {
  const { token } = z.object({ token: z.string().regex(/^[\w-]{43}$/) }).parse(data);
  (await cookies()).set(ownerCookie, token, { ...options, path: '/platform', maxAge: 3600 });
}
export async function api(path: string, body?: unknown, authenticated = true) {
  const token = authenticated ? (await cookies()).get(ownerCookie)?.value : undefined;
  const route = '/v1/platform/auth/' + path;
  const method = body ? 'POST' : 'GET';
  const response = await apiFetch(route, {
    method,
    signal: AbortSignal.timeout(12000),
    headers: {
      ...(['verify', 'github/verify', 'passkeys/login/finish'].includes(path)
        ? { 'user-agent': (await headers()).get('user-agent') ?? '' }
        : {}),
      ...(token ? { authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (response.status === 503 && path === 'github/verify') {
    const result = z.object({ error: z.object({ code: z.literal('registration_closed') }) });
    if (result.safeParse(await response.json()).success) throw new RegistrationClosed();
  }
  if (!response.ok) throw Error('Account request failed');
  return response.json() as Promise<unknown>;
}
