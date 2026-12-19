import { afterEach, expect, it, vi } from 'vitest';
const jar = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: async () => jar, headers: async () => new Headers() }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.clearAllMocks();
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
