import { z } from 'zod';
export function workspace(state: string | null) {
  const id = /^([a-f0-9-]{36})\.[A-Za-z0-9_-]{43}$/.exec(state ?? '')?.[1];
  return z.string().uuid().safeParse(id).success ? id : undefined;
}
export function single(params: URLSearchParams, key: string) {
  return params.getAll(key).length === 1 ? params.get(key) : null;
}
export function authorizeUrl(raw: unknown, org: string, origin: string) {
  if (typeof raw !== 'string' || !raw.startsWith('https://github.com/login/oauth/authorize?'))
    return;
  const { searchParams: params, hash } = new URL(raw);
  const keys = ['client_id', 'state', 'redirect_uri', 'code_challenge', 'code_challenge_method'];
  if (
    hash ||
    Array.from(params.keys()).length !== keys.length ||
    !keys.every((key) => single(params, key))
  )
    return;
  if (
    workspace(params.get('state')) !== org ||
    params.get('redirect_uri') !==
      (process.env.ONLEASH_GITHUB_WEB_ORIGIN || origin) + '/platform/github/verify' ||
    params.get('code_challenge_method') !== 'S256' ||
    !/^[A-Za-z0-9_-]{43}$/.test(params.get('code_challenge') ?? '') ||
    !/^[A-Za-z0-9_.-]{1,100}$/.test(params.get('client_id') ?? '')
  )
    return;
  return new URL(raw).href;
}
// Never put callback credentials in the result URL or its referrer.
export function finish(location = '/platform/github?result=failed') {
  return new Response(null, {
    status: 303,
    headers: { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
}
