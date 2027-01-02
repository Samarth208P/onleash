import { afterEach, expect, it, vi } from 'vitest';
import { edgeHeader, sourceHeader, vercelIngress } from '@leash/shared/ingress';
const jar = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
const incoming = vi.hoisted(() => vi.fn(() => new Headers()));
vi.mock('next/headers', () => ({ cookies: async () => jar, headers: async () => incoming() }));
afterEach(() => {
  incoming.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.clearAllMocks();
});

it('rejects ambiguous API destinations before sending credentials', async () => {
  vi.stubEnv('LEASH_API_URL', 'https://api.example');
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const { apiFetch } = await import('../src/lib/api-fetch');
  for (const path of [
    '@other.example/login',
    '//other.example',
    '/a/../b',
    '/a/%2e%2e/b',
    '/a#b',
  ]) {
    await expect(
      apiFetch(path, {
        method: 'GET',
        headers: { authorization: 'Bearer fixture' },
        signal: AbortSignal.timeout(1000),
      }),
    ).rejects.toThrow('API path');
  }
  expect(fetch).not.toHaveBeenCalled();
});

it('relays only the edge source for wallet and GitHub calls, without exposing the address', async () => {
  vi.stubEnv('VERCEL', '1');
  vi.stubEnv('LEASH_API_URL', 'https://api.example');
  vi.stubEnv('LEASH_WEB_INGRESS_SECRET', '1'.repeat(64));
  const ingress = vercelIngress()!;
  const ip = '2001:db8::1';
  const supplied = new Headers({
    [edgeHeader]: ip,
    'x-forwarded-for': '192.0.2.2',
    [sourceHeader]: 'untrusted',
  });
  incoming.mockReturnValue(supplied);
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => Response.json({}));
  vi.stubGlobal('fetch', fetch);
  const { ownerChallenge } = await import('../src/app/platform/actions');
  const { api } = await import('../src/app/auth/client');
  await ownerChallenge('owner');
  await api('github/verify', {}, false);
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const [url, options] of fetch.mock.calls) {
    const path = new URL(String(url)).pathname;
    const outgoing = new Headers(options?.headers);
    const proof = outgoing.get(sourceHeader)!;
    expect(proof).not.toContain(ip);
    expect(outgoing.has(edgeHeader)).toBe(false);
    expect(outgoing.has('x-forwarded-for')).toBe(false);
    expect(ingress.resolve(undefined, proof, 'POST', path)).toBe(
      ingress.resolve(ip, undefined, 'POST', path),
    );
  }
  incoming.mockReturnValue(new Headers());
  await expect(api('github/verify', {}, false)).rejects.toThrow('Missing trusted request source');
  vi.stubEnv('LEASH_API_URL', 'http://api.example');
  await expect(api('github/verify', {}, false)).rejects.toThrow('HTTPS API origin');
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('distinguishes unavailable sign-in, rate limits and a rejected proof without exposing server details', async () => {
  const { ownerChallenge, ownerSignIn } = await import('../src/app/platform/actions');
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('Network failure'))
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({}, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ error: { message: 'private' } }, { status: 403 }));
  vi.stubGlobal('fetch', fetch);
  const unavailable = {
    ok: false,
    error: 'Sign-in service unavailable. Wait a moment and reload the page.',
  };
  expect(await ownerChallenge('owner')).toMatchObject(unavailable);
  expect(await ownerSignIn('challenge', 'signature')).toMatchObject(unavailable);
  expect(await ownerChallenge('owner')).toMatchObject({
    ok: false,
    rateLimited: true,
    error: 'Too many sign-in attempts. Wait a minute and try again.',
  });
  expect(await ownerSignIn('challenge', 'signature')).toMatchObject({
    ok: false,
    error: 'Sign-in verification failed. Try again.',
  });
  expect(jar.set).not.toHaveBeenCalled();
});

it('keeps owner and workspace credentials server-only and short-lived in production', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  const { saveSession, flowOptions } = await import('../src/app/auth/client');
  const { ownerSignIn, platformSignOut } = await import('../src/app/platform/actions');
  const { saveOrganizationSession } = await import('../src/lib/organization-session');
  const token = 'X'.repeat(43);
  const flags = { secure: true, httpOnly: true, sameSite: 'lax' };
  expect(flowOptions).toEqual({ ...flags, path: '/auth/github/callback', maxAge: 300 });
  await saveSession({ token });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ token, owner: 'owner' })));
  expect(await ownerSignIn('challenge', 'signature')).toEqual({
    ok: true,
    data: { owner: 'owner' },
  });
  await saveOrganizationSession(token);
  const owner = ['leash-platform-owner', token, { ...flags, path: '/platform', maxAge: 3600 }];
  expect(jar.set.mock.calls.slice(0, 3)).toEqual([
    owner,
    owner,
    ['leash-organization-session', token, { ...flags, path: '/', maxAge: 3600 }],
  ]);
  await platformSignOut('owner');
  expect(jar.set).toHaveBeenCalledWith('leash-platform-owner', '', {
    ...flags,
    path: '/platform',
    maxAge: 0,
  });
});
it('rejects malformed action arguments before selecting a credential', async () => {
  const { platformRead, platformWrite } = await import('../src/app/platform/actions');
  vi.stubGlobal('fetch', vi.fn());
  for (const audience of ['bad', null, [], false]) {
    expect((await platformRead('/capabilities', audience as never)).ok).toBe(false);
    expect((await platformWrite('/events', audience as never)).ok).toBe(false);
  }
  expect((await platformWrite(['/owner/pause'] as never, 'owner')).ok).toBe(false);
  expect((await platformRead(['/agents'] as never, 'owner')).ok).toBe(false);
  expect(jar.get).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});
it('does not retry an expired owner session with the workspace credential', async () => {
  const { platformWrite } = await import('../src/app/platform/actions');
  jar.get.mockImplementation((name: string) => ({
    value: name === 'leash-platform-owner' ? 'expired' : 'workspace',
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(Response.json({ error: { message: 'Expired' } }, { status: 401 })),
  );
  expect((await platformWrite('/owner/pause', 'owner')).ok).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining('/owner/pause'),
    expect.objectContaining({
      headers: expect.objectContaining({ authorization: 'Bearer expired' }),
      redirect: 'error',
      cache: 'no-store',
    }),
  );
});

it('requires the same scheme, host and port for browser actions', async () => {
  const { proxy } = await import('../src/proxy');
  const origin = 'https://owner.example:8443';
  const check = (headers: Record<string, string>) =>
    proxy(
      new Request(origin + '/platform', {
        method: 'POST',
        headers: { host: 'owner.example:8443', ...headers },
      }),
    );
  expect(check({ origin })).toBeUndefined();
  expect(check({ origin, 'sec-fetch-site': 'same-origin' })).toBeUndefined();
  expect(proxy(new Request(origin + '/auth/github/callback'))).toBeUndefined();
  for (const headers of [
    {},
    { origin: 'null' },
    { origin: 'https://owner.example' },
    { origin: 'http://owner.example:8443' },
    { origin: 'https://other.example', 'x-forwarded-host': 'other.example' },
    { origin, 'sec-fetch-site': 'same-site' },
  ]) {
    expect(check(headers as Record<string, string>)?.status).toBe(403);
  }
});
