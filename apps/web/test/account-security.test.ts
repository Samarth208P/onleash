import { afterEach, expect, it, vi } from 'vitest';
import { sessions, revokeSession, revokeAll, deleteAccount } from '../src/app/auth/actions';

const jar = vi.hoisted(() => ({ get: () => ({ value: 'owner' }), set: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: async () => jar }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('keeps session metadata across pages and targets only a validated session ID', async () => {
  const id = 'b5d51c23-8a13-4daa-82df-eeb62d06ce5b';
  const item = {
    id,
    device_label: 'iPhone',
    created_at: '2026-01-01T12:00:00Z',
    expires_at: '2026-01-01T13:00:00Z',
    current_session: false,
  };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ items: [{ ...item, token_hash: 'hidden' }], next_cursor: id }),
    )
    .mockResolvedValueOnce(
      Response.json({
        items: [{ ...item, id: 'b5d51c23-8a13-4daa-82df-eeb62d06ce5c', current_session: true }],
        next_cursor: null,
      }),
    )
    .mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetch);
  const result = await sessions();
  expect(result[0]).toEqual(item);
  expect(result[1]?.current_session).toBe(true);
  await expect(revokeSession('invalid')).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(2);
  await revokeSession(id);
  expect(fetch).toHaveBeenLastCalledWith(
    expect.stringMatching(/sessions\/revoke$/),
    expect.objectContaining({
      body: JSON.stringify({ id }),
      headers: expect.objectContaining({ authorization: 'Bearer owner' }),
    }),
  );
  expect(jar.set).not.toHaveBeenCalled();
});
it('only clears the local sign-in after global revocation succeeds', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetch);
  await expect(revokeAll()).rejects.toThrow();
  expect(jar.set).not.toHaveBeenCalled();
  await revokeAll();
  expect(fetch).toHaveBeenLastCalledWith(
    expect.stringMatching(/sessions\/revoke-all$/),
    expect.objectContaining({ method: 'POST' }),
  );
  expect(jar.set).toHaveBeenCalledWith(
    'leash-platform-owner',
    '',
    expect.objectContaining({ path: '/platform', maxAge: 0 }),
  );
});

it('requires account-bound confirmation and clears sign-in only after deletion succeeds', async () => {
  const id = 'b5d51c23-8a13-4daa-82df-eeb62d06ce5b';
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({}, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetch);
  await expect(deleteAccount('invalid')).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
  await expect(deleteAccount(id)).rejects.toThrow();
  expect(jar.set).not.toHaveBeenCalled();
  await deleteAccount(id);
  expect(fetch).toHaveBeenLastCalledWith(
    expect.stringMatching(/delete-account$/),
    expect.objectContaining({ body: JSON.stringify({ expected_account: id, confirm: true }) }),
  );
  expect(jar.set).toHaveBeenCalledWith(
    'leash-platform-owner',
    '',
    expect.objectContaining({ maxAge: 0 }),
  );
});
