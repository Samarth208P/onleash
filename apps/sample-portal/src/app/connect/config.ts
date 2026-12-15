import { platformUrl } from '@onleash/shared';
import { z } from 'zod';
export function connectionConfig() {
  const result = z
    .object({
      api: platformUrl,
      web: platformUrl,
      portal: platformUrl,
      key: z.string().regex(/^leash_[A-Za-z0-9_-]{43}$/),
      event: z.string().uuid(),
      role: z.string().min(1),
      resource: z.string().min(1),
      action: z.string().regex(/^[a-z][a-z0-9_.-]*:[a-z][a-z0-9_.-]*$/),
    })
    .safeParse({
      api: process.env.LEASH_API_URL,
      web: process.env.LEASH_WEB_URL,
      portal: process.env.LEASH_PORTAL_URL,
      key: process.env.LEASH_ORGANIZATION_KEY,
      event: process.env.LEASH_EVENT_ID,
      role: process.env.LEASH_EVENT_ROLE,
      resource: process.env.LEASH_EVENT_RESOURCE,
      action: process.env.LEASH_EVENT_ACTION,
    });
  if (!result.success) return null;
  if (
    [result.data.api, result.data.web, result.data.portal].some((s) => new URL(s).pathname !== '/')
  )
    return null;
  return result.data;
}
export const pendingCookie = 'leash-connect-pending';
export const connectionCookie = 'leash-portal-connection';
export const jobCookie = 'leash-portal-job';
export const jobStartCookie = 'leash-portal-job-start';
export const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/connect',
  maxAge: 3600,
};
export async function platformFetch(
  config: NonNullable<ReturnType<typeof connectionConfig>>,
  path: string,
  body: unknown,
  key?: string,
) {
  return fetch(new URL('/v1/platform' + path, config.api), {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    headers: {
      authorization: `Bearer ${config.key}`,
      'content-type': 'application/json',
      ...(key ? { 'idempotency-key': key } : {}),
    },
    body: JSON.stringify(body),
  });
}
