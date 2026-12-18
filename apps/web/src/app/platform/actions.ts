'use server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import {
  organizationCredential,
  saveOrganizationSession,
  endOrganizationSession,
} from '../../lib/organization-session';

const ownerCookie = 'leash-platform-owner';
const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/platform',
  maxAge: 3600,
};
type Reply = { ok: true; data: unknown } | { ok: false; error: string };
async function call(
  path: string,
  method: 'GET' | 'POST',
  body?: unknown,
  token?: string,
  idempotencyKey?: string,
): Promise<Reply> {
  try {
    const response = await fetch(
      (process.env.LEASH_API_URL || 'http://127.0.0.1:3002') + '/v1/platform' + path,
      {
        method,
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
    );
    const data: unknown = await response.json();
    if (!response.ok) {
      const error = z.object({ error: z.object({ message: z.string() }) }).safeParse(data);
      return {
        ok: false,
        error: error.success ? error.data.error.message : 'This action could not be completed.',
      };
    }
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      error:
        'The Leash API is unavailable. Your changes have not been confirmed. Retry when it reconnects.',
    };
  }
}
export async function ownerChallenge(address: string) {
  return call('/auth/challenge', 'POST', { address });
}
export async function ownerSignIn(challenge_id: string, signature: string): Promise<Reply> {
  const result = await call('/auth/verify', 'POST', { challenge_id, signature });
  if (!result.ok) return result;
  const parsed = z
    .object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), owner: z.string() })
    .safeParse(result.data);
  if (!parsed.success) return { ok: false, error: 'Unexpected sign-in response.' };
  (await cookies()).set(ownerCookie, parsed.data.token, cookieOptions);
  return { ok: true, data: { owner: parsed.data.owner } };
}
export async function organizationSignIn(key: string): Promise<Reply> {
  if (!/^leash_[A-Za-z0-9_-]{43}$/.test(key))
    return { ok: false, error: 'Enter a valid organization API key.' };
  // Exchange the long-lived key once for a one-hour session; only the session reaches the cookie.
  const session = await call('/organization/session', 'POST', {}, key);
  if (!session.ok) return session;
  const parsed = z
    .object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
    .safeParse(session.data);
  if (!parsed.success) return { ok: false, error: 'Unexpected sign-in response.' };
  await saveOrganizationSession(parsed.data.token);
  return call('/events', 'GET', undefined, parsed.data.token);
}
export async function platformSignOut(audience: 'owner' | 'organization') {
  if (audience !== 'owner' && audience !== 'organization') return;
  if (audience === 'organization') return endOrganizationSession();
  const jar = await cookies();
  const token = jar.get(ownerCookie)?.value;
  if (token) await call('/auth/logout', 'POST', {}, token);
  jar.set(ownerCookie, '', { ...cookieOptions, maxAge: 0 });
}
export async function platformRead(
  path: string,
  audience: 'owner' | 'organization' | 'public',
): Promise<Reply> {
  const permitted =
    audience === 'owner'
      ? /^\/(me|actions|agents|organizations|owner\/(connections|activity|jobs)|agents\/[0-9a-f-]{36}(\/audit(\?before=[1-9][0-9]{0,18})?|\/activity(\?from=[0-9TZ:.-]{24}&to=[0-9TZ:.-]{24}(&cursor=[0-9a-f-]{36})?|\?cursor=[0-9a-f-]{36})?|\/metrics\?(days=(7|30)|from=[0-9TZ:.-]{24}&to=[0-9TZ:.-]{24}))?)$/
      : audience === 'organization'
        ? /^\/(events|organization\/(connections|activity))$/
        : /^(\/capabilities|\/(events|connect-sessions)\/[0-9a-f-]{36})$/;
  if (!permitted.test(path)) return { ok: false, error: 'Invalid platform request.' };
  return call(
    path,
    'GET',
    undefined,
    audience === 'public'
      ? undefined
      : audience === 'owner'
        ? (await cookies()).get(ownerCookie)?.value
        : await organizationCredential(),
  );
}
export async function platformWrite(
  path: string,
  audience: 'owner' | 'organization',
  body: unknown = {},
  idempotencyKey?: string,
): Promise<Reply> {
  const permitted =
    audience === 'owner'
      ? /^\/(organizations(\/[0-9a-f-]{36}\/key)?|agents(\/managed|\/challenge|\/[0-9a-f-]{36}\/(disable|pause|resume|keys\/(challenge|rotate|managed)))?|owner\/pause|actions\/[0-9a-f-]{36}\/decision|connections|owner\/jobs\/[0-9a-f-]{36}\/cancel|owner\/connections\/[0-9a-f-]{36}\/(revoke|limit|token|mcp-pair))$/
      : /^\/(events(\/[0-9a-f-]{36}\/close)?|organization\/connections\/[0-9a-f-]{36}\/revoke)$/;
  if (!permitted.test(path)) return { ok: false, error: 'Invalid platform action.' };
  if (idempotencyKey && !/^[A-Za-z0-9_.:-]{8,128}$/.test(idempotencyKey))
    return { ok: false, error: 'Invalid operation identifier.' };
  return call(
    path,
    'POST',
    body,
    audience === 'owner'
      ? (await cookies()).get(ownerCookie)?.value
      : await organizationCredential(),
    idempotencyKey,
  );
}

export async function openOwnedOrganization(id: string): Promise<Reply> {
  if (!z.string().uuid().safeParse(id).success)
    return { ok: false, error: 'Invalid organization.' };
  const result = await call(
    `/organizations/${id}/session`,
    'POST',
    {},
    (await cookies()).get(ownerCookie)?.value,
  );
  if (!result.ok) return result;
  const parsed = z
    .object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
    .safeParse(result.data);
  if (!parsed.success) return { ok: false, error: 'Unexpected organization response.' };
  await saveOrganizationSession(parsed.data.token);
  return { ok: true, data: { organization_id: id } };
}
