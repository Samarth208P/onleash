import { afterEach, expect, it, vi } from 'vitest';
import { platformRead, platformWrite } from '../src/app/platform/actions';
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'leash-platform-owner' ? { value: 'owner-session' } : undefined,
  }),
}));
afterEach(() => vi.unstubAllGlobals());

it('only forwards owner review pages and explicit review writes', async () => {
  const path = '/owner/action-reviews';
  const id = '323b111e-262a-4f5c-9a2f-3097d9e3368d';
  const decision = { outcome: 'inconclusive', evidence: 'No exact match' };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ items: [] })),
  );
  expect((await platformRead(path, 'organization')).ok).toBe(false);
  expect((await platformRead(path + '?closed=true&owner=other', 'owner')).ok).toBe(false);
  expect((await platformWrite(path + '/' + id, 'organization', decision)).ok).toBe(false);
  expect((await platformWrite(path + '/' + id + '/retry', 'owner', decision)).ok).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
  for (const q of ['', '?closed=true', '?cursor=' + id, '?closed=true&cursor=' + id])
    expect((await platformRead(path + q, 'owner')).ok).toBe(true);
  expect((await platformWrite(path + '/' + id, 'owner', decision)).ok).toBe(true);
  expect(fetch).toHaveBeenLastCalledWith(
    expect.stringContaining(path + '/' + id),
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify(decision),
      headers: expect.objectContaining({ authorization: 'Bearer owner-session' }),
    }),
  );
});
