import { expect, test, vi, beforeEach } from 'vitest';
import { RegistrationClosed, signInDestination } from '../src/app/auth/destination';
import { GET } from '../src/app/auth/github/callback/route';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  api: vi.fn(),
  saveSession: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: async () => mocks }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw Error(url);
  },
}));
vi.mock('../src/app/auth/client', () => ({
  ...mocks,
  flowCookie: 'flow',
  flowOptions: { path: '/auth/github/callback' },
}));
const invite = 'session=11111111-1111-4111-8111-111111111111';
const callback = (query: string) =>
  GET(new Request('https://example.org/auth/github/callback?' + query));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockReturnValue({ value: 'state.verifier.' + invite });
});

test('returns only to known owner screens and valid invitations', () => {
  expect(signInDestination('organizations')).toBe('/platform/organizations#organization-access');
  expect(signInDestination('settings', 'failed')).toBe('/platform?signin=failed#settings');
  expect(signInDestination(invite, 'unavailable')).toBe(
    '/platform/connect?' + invite + '&signin=unavailable',
  );
  for (const bad of ['//example.org', invite + '&next=evil', 'event=invalid', null])
    expect(signInDestination(bad)).toBe('/platform');
});

test('cancellation retains the invitation and clears only the matching flow', async () => {
  await expect(callback('state=state&error=access_denied')).rejects.toThrow(
    '/platform/connect?' + invite + '&signin=cancelled',
  );
  expect(mocks.set).toHaveBeenCalledWith('flow', '', { path: '/auth/github/callback', maxAge: 0 });
  expect(mocks.api).not.toHaveBeenCalled();
});
test('returns a closed registration notice without issuing a session', async () => {
  mocks.api.mockRejectedValueOnce(new RegistrationClosed());
  await expect(callback('state=state&code=test')).rejects.toThrow(
    '/platform/connect?' + invite + '&signin=closed',
  );
  expect(mocks.saveSession).not.toHaveBeenCalled();
});
test('a stale or duplicate state cannot consume a newer sign-in', async () => {
  for (const q of ['state=wrong&code=test', 'state=state&state=other&code=test'])
    await expect(callback(q)).rejects.toThrow('/platform?signin=failed');
  expect(mocks.set).not.toHaveBeenCalled();
  expect(mocks.api).not.toHaveBeenCalled();
});
test('exchanges a single code and preserves the invitation on verification failure', async () => {
  mocks.api.mockRejectedValueOnce(Error('private'));
  await expect(callback('state=state&code=test')).rejects.toThrow(
    '/platform/connect?' + invite + '&signin=failed',
  );
  expect(mocks.saveSession).not.toHaveBeenCalled();
  mocks.api.mockResolvedValueOnce({ token: 'session' });
  await expect(callback('state=state&code=test')).rejects.toThrow('/platform/connect?' + invite);
  expect(mocks.saveSession).toHaveBeenCalledWith({ token: 'session' });
});
