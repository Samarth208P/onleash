import { cookies, headers } from 'next/headers';
import { z } from 'zod';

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
  const response = await fetch(
    (process.env.LEASH_API_URL || 'http://127.0.0.1:3002') + '/v1/platform/auth/' + path,
    {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
      headers: {
        ...(['verify', 'github/verify', 'passkeys/login/finish'].includes(path)
          ? { 'user-agent': (await headers()).get('user-agent') ?? '' }
          : {}),
        ...(token ? { authorization: 'Bearer ' + token } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
  );
  if (!response.ok) throw Error('Account request failed');
  return response.json() as Promise<unknown>;
}
