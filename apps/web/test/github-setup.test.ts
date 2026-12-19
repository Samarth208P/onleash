import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET } from '../src/app/platform/github/callback/route';
import { GET as verify } from '../src/app/platform/github/verify/route';
import { startGithubSetup } from '../src/app/platform/actions';

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'leash-platform-owner' ? { value: 'owner-session' } : undefined,
  }),
}));
const org = '323b111e-262a-4f5c-9a2f-3097d9e3368d';
const state = org + '.' + 'x'.repeat(43);
const callback = (query: string) =>
  GET(new Request('https://example.test/platform/github/callback?' + query));
beforeEach(() => {
  vi.stubEnv('ONLEASH_GITHUB_WEB_ORIGIN', 'https://example.test');
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('allows only workspace-bound GitHub authorization with the exact PKCE return URL', async () => {
  const params = new URLSearchParams({
    client_id: 'Iv1.test',
    state,
    redirect_uri: 'https://example.test/platform/github/verify',
    code_challenge: 'z'.repeat(43),
    code_challenge_method: 'S256',
  });
  const url = 'https://github.com/login/oauth/authorize?' + params;
  for (const bad of [
    url.replace('github.com', 'github.com.example.org'),
    url.replace(org, org.replace('3', '4')),
    url + '&state=' + state,
    url.replace('S256', 'plain'),
    url.replace('example.test', 'wrong.test'),
    url + '&scope=repo',
  ]) {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: 'authorize', url: bad }));
    expect((await callback('installation_id=42&state=' + state)).headers.get('location')).toBe(
      '/platform/github?result=failed',
    );
  }
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: 'authorize', url }));
  expect((await callback('installation_id=42&state=' + state)).headers.get('location')).toBe(url);
});

it('exchanges the OAuth callback once and redirects without code or state', async () => {
  const request = (query: string) =>
    verify(new Request('https://example.test/platform/github/verify?' + query));
  const query = 'state=' + state + '&code=abc';
  for (const bad of [
    query + '&code=def',
    query + '&state=' + state,
    query + '&error=denied',
    query.replace(org, 'x'),
    query.replace('abc', ''),
  ]) {
    expect((await request(bad)).headers.get('location')).toBe('/platform/github?result=failed');
  }
  expect(fetch).not.toHaveBeenCalled();
  const review = '67e60ba8-18a7-423e-9ee6-f481dd90d0fb';
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ review }));
  const result = await request(query);
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining('/organizations/' + org + '/github/verify'),
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ state, code: 'abc' }),
      headers: expect.objectContaining({ authorization: 'Bearer owner-session' }),
    }),
  );
  expect(result.headers.get('location')).toBe(
    '/platform/github?workspace=' + org + '&review=' + review,
  );
  expect(result.headers.get('referrer-policy')).toBe('no-referrer');
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ review: review + '&code=abc' }));
  expect((await request(query)).headers.get('location')).toBe('/platform/github?result=failed');
});

it('only redirects to the expected GitHub App installation flow for this workspace', async () => {
  const url = 'https://github.com/apps/example-app/installations/new?state=' + state;
  for (const bad of [
    url.replace('github.com', 'github.com.example.org'),
    url.replace(org, org.replace('3', '4')),
    url + '&redirect_uri=other',
  ]) {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ url: bad }));
    expect(await startGithubSetup(org)).toMatchObject({ ok: false });
  }
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ url }));
  expect(await startGithubSetup(org)).toEqual({ ok: true, url });
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining('/organizations/' + org + '/github/setup'),
    expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ authorization: 'Bearer owner-session' }),
    }),
  );
});
it('sends the callback to the originating workspace and strips provider parameters', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: 'pending_verification' }));
  const res = await callback(
    'installation_id=42&state=' + state + '&setup_action=install&code=unused',
  );
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining('/organizations/' + org + '/github/callback'),
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ state, installation_id: 42 }),
      headers: expect.objectContaining({ authorization: 'Bearer owner-session' }),
    }),
  );
  expect(res.headers.get('location')).toBe('/platform/github?result=pending');
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  expect(res.headers.get('cache-control')).toBe('no-store');
});
it('rejects ambiguous callbacks, invalid identifiers, errors and replays', async () => {
  for (const query of [
    'state=bad&installation_id=1',
    'state=' + state + '&installation_id=9007199254740992',
    'state=' + state + '&installation_id=1&installation_id=2',
    'state=' + state + '&installation_id=1&error=denied',
    'state=' + state + '&state=' + state + '&installation_id=1',
  ]) {
    expect((await callback(query)).headers.get('location')).toBe('/platform/github?result=failed');
  }
  expect(fetch).not.toHaveBeenCalled();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({}, { status: 409 }));
  expect((await callback('state=' + state + '&installation_id=1')).headers.get('location')).toBe(
    '/platform/github?result=failed',
  );
});
