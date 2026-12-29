import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const jar = vi.hoisted(() => ({
  values: new Map<string, string>(),
  set: vi.fn(),
  get: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: async () => jar }));

import {
  endOrganizationSession,
  organizationCredential,
  saveOrganizationSession,
} from '../src/lib/organization-session';
import {
  organizationSignIn,
  platformRead,
  platformSignOut,
  platformWrite,
  workspaceSnapshot,
} from '../src/app/platform/actions';
import { listRequests, connectOrg, disconnectOrg } from '../src/lib/organizer';

beforeEach(() => {
  jar.values.clear();
  jar.get.mockImplementation((name: string) => {
    const value = jar.values.get(name);
    return value === undefined ? undefined : { value };
  });
  jar.set.mockImplementation((name: string, value: string) => jar.values.set(name, value));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json(
        url.endsWith('/session')
          ? { token: 'S'.repeat(43) }
          : url.includes('/agent-requests')
            ? { items: [], next_cursor: null }
            : { items: [] },
      ),
    ),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('one organization session across workspaces', () => {
  it('treats a visitor without a session as signed out, not as an error', async () => {
    expect(await workspaceSnapshot()).toEqual({ ok: false, signedOut: true, error: '' });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('still reports a failure for a visitor with a session', async () => {
    await saveOrganizationSession('S'.repeat(43));
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ message: 'Route not found', statusCode: 404 }, { status: 404 }),
    );
    expect(await workspaceSnapshot()).toEqual({
      ok: false,
      error:
        'The workspace service is unavailable. Ask the operator to check that the website and API are on matching releases.',
    });
  });
  it('rejects event creation from a stale tab before sending a write', async () => {
    await saveOrganizationSession('S'.repeat(43));
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        organization_id: '323b111e-262a-4f5c-9a2f-3097d9e3368d',
        name: 'North',
        role: 'admin',
      }),
    );
    const result = await platformWrite(
      '/events',
      'organization',
      {},
      undefined,
      '61fd3d13-8605-4e73-875d-6734475e64b7',
    );
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringContaining('Workspace changed'),
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/organization/context'),
      expect.objectContaining({ method: 'GET' }),
    );
  });
  it('uses platform sign-in to access qualification without exposing the key in the cookie', async () => {
    expect((await organizationSignIn('leash_' + 'K'.repeat(43))).ok).toBe(true);
    expect(await listRequests()).toEqual({ ok: true, data: { items: [], next_cursor: null } });
    expect(jar.set).toHaveBeenCalledWith(
      'leash-organization-session',
      'S'.repeat(43),
      expect.objectContaining({ path: '/', httpOnly: true, maxAge: 3600 }),
    );
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringContaining('/v1/agent-requests'),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer ' + 'S'.repeat(43) }),
      }),
    );
  });

  it('uses qualification sign-in to access platform and logs out the shared session', async () => {
    expect((await connectOrg('leash_' + 'K'.repeat(43))).ok).toBe(true);
    expect((await platformRead('/events', 'organization')).ok).toBe(true);
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringContaining('/v1/platform/events'),
      expect.objectContaining({
        headers: expect.objectContaining({ authorization: 'Bearer ' + 'S'.repeat(43) }),
      }),
    );
    await platformSignOut('organization');
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringContaining('/organization/logout'),
      expect.objectContaining({
        headers: expect.objectContaining({ authorization: 'Bearer ' + 'S'.repeat(43) }),
      }),
    );
    expect(await organizationCredential()).toBeUndefined();
  });

  it('prefers the new session and clears legacy paths on sign-in', async () => {
    jar.values.set('onleash-org', 'legacy');
    expect(await organizationCredential()).toBe('legacy');
    await saveOrganizationSession('new');
    expect(await organizationCredential()).toBe('new');
    expect(jar.set).toHaveBeenCalledWith(
      'onleash-org',
      '',
      expect.objectContaining({ path: '/dashboard', maxAge: 0 }),
    );
    expect(jar.set).toHaveBeenCalledWith(
      'leash-platform-org',
      '',
      expect.objectContaining({ path: '/platform', maxAge: 0 }),
    );
  });

  it('clears all visible sessions when logout cannot reach the API', async () => {
    jar.values.set('leash-organization-session', 'shared');
    jar.values.set('onleash-org', 'old-dashboard');
    jar.values.set('leash-platform-org', 'old-platform');
    vi.mocked(fetch).mockRejectedValue(Error('offline'));
    await endOrganizationSession();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(await organizationCredential()).toBeUndefined();
  });

  it('qualification logout also invalidates the shared platform session', async () => {
    await saveOrganizationSession('shared');
    await disconnectOrg();
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringContaining('/organization/logout'),
      expect.objectContaining({
        headers: expect.objectContaining({ authorization: 'Bearer shared' }),
      }),
    );
    expect(await organizationCredential()).toBeUndefined();
  });
});
