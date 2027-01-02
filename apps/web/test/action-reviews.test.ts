import { platformFixtures } from '../../../packages/shared/test/platform-fixtures';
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
  expect((await platformRead(path + '?summary=true', 'organization')).ok).toBe(false);
  expect((await platformRead(path + '?summary=true&closed=true', 'owner')).ok).toBe(false);
  expect((await platformRead(path + '?closed=true&owner=other', 'owner')).ok).toBe(false);
  expect((await platformWrite(path + '/' + id, 'organization', decision)).ok).toBe(false);
  expect((await platformWrite(path + '/' + id + '/retry', 'owner', decision)).ok).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
  for (const q of [
    '',
    '?summary=true',
    '?closed=true',
    '?cursor=' + id,
    '?closed=true&cursor=' + id,
  ])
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

it.each([
  [429, 'busy', 'pending job'],
  [429, 'pending_limit', 'outstanding actions'],
  [429, 'limit_reached', 'existing agent'],
  [429, 'rate_limited', 'Wait a minute'],
  [503, 'capacity_limited', 'review and revoke'],
  [503, 'registration_closed', 'Existing accounts can still sign in'],
  [502, 'unknown', 'Wait a moment'],
] as const)('gives safe recovery instructions for %s %s', async (status, code, hint) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({ error: { code, message: 'other tenant details' } }, { status }),
    ),
  );
  const response = await platformRead('/owner/action-reviews', 'owner');
  expect(response).toMatchObject({ ok: false, error: expect.stringContaining(hint) });
  expect(JSON.stringify(response)).not.toContain('other tenant details');
});

it.each(platformFixtures)(
  'keeps $contract on its intended credential boundary',
  async ({ contract, path, valid }) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({})),
    );
    expect((await platformWrite(path, 'organization', valid)).ok).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    const owner = await platformWrite(path, 'owner', valid);
    if (contract === 'proposal') {
      expect(owner.ok).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
    } else {
      expect(owner.ok).toBe(true);
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining(path),
        expect.objectContaining({
          body: JSON.stringify(valid),
          headers: expect.objectContaining({ authorization: 'Bearer owner-session' }),
        }),
      );
    }
  },
);
