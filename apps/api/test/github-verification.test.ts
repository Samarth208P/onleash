import { afterEach, expect, it, vi } from 'vitest';
import { verifyGithubInstallation } from '../src/github-verification.js';

const input = {
  appId: 123,
  installationId: 7,
  code: 'abc',
  codeVerifier: 'a'.repeat(43),
  clientId: 'client',
  clientSecret: 'secret',
  redirectUri: 'https://example.test/callback',
};
const user = { id: 5, login: 'alice', type: 'User' };
const organization = { id: 6, login: 'Acme', type: 'Organization' };
const installation = {
  id: 7,
  app_id: 123,
  target_id: 6,
  target_type: 'Organization',
  account: organization,
  suspended_at: null,
  repository_selection: 'selected',
  permissions: { issues: 'write' },
};
const repo = {
  id: 9,
  owner: organization,
  full_name: 'Acme/docs',
  disabled: false,
  archived: false,
  has_issues: true,
  permissions: { pull: true, push: true },
};
const membership = { role: 'admin', state: 'active', organization };
function provider(
  patch: Record<string, unknown> = {},
  member: Record<string, unknown> = {},
  repos: object[] = [repo],
  count = repos.length,
) {
  const responses: Record<string, unknown> = {
    '/login/oauth/access_token': { access_token: 'transient' },
    '/user': user,
    '/user/installations': { total_count: 1, installations: [{ ...installation, ...patch }] },
    '/user/memberships/orgs/Acme': { ...membership, ...member },
    '/user/installations/7/repositories': { total_count: count, repositories: repos },
    '/applications/client/token': {},
  };
  const calls = vi.fn(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    if (!responses[path] || init.redirect !== 'error') throw Error('unexpected provider request');
    return Response.json(responses[path]);
  });
  vi.stubGlobal('fetch', calls);
  return calls;
}
afterEach(() => vi.unstubAllGlobals());
it('checks admin authority, filters repository scope and revokes the temporary user token', async () => {
  const calls = provider({}, {}, [
    repo,
    { ...repo, id: 10, full_name: 'Acme/read', permissions: { pull: true } },
    { ...repo, id: 11, full_name: 'Acme/off', has_issues: false },
    { ...repo, id: 12, archived: true },
    { ...repo, id: 13, disabled: true },
    { ...repo, id: 14, owner: user },
    { ...repo, id: 15, full_name: 'other/docs' },
  ]);
  expect(await verifyGithubInstallation(input)).toEqual({
    userId: 5,
    accountId: 6,
    accountType: 'Organization',
    accountLogin: 'Acme',
    repositories: [
      { id: 9, fullName: 'Acme/docs', canReadIssues: true, canComment: true },
      { id: 10, fullName: 'Acme/read', canReadIssues: true, canComment: false },
      { id: 11, fullName: 'Acme/off', canReadIssues: false, canComment: false },
    ],
  });
  expect(JSON.parse(String(calls.mock.calls[0]?.[1].body))).toMatchObject({
    code_verifier: input.codeVerifier,
    redirect_uri: input.redirectUri,
  });
  expect(calls).toHaveBeenLastCalledWith(
    'https://api.github.com/applications/client/token',
    expect.objectContaining({ method: 'DELETE' }),
  );
});
it('accepts the authenticated personal account and respects read-only installation permissions', async () => {
  provider(
    { account: user, target_id: 5, target_type: 'User', permissions: { issues: 'read' } },
    {},
    [{ ...repo, owner: user, full_name: 'alice/docs' }],
  );
  expect(await verifyGithubInstallation(input)).toMatchObject({
    accountType: 'User',
    repositories: [{ canReadIssues: true, canComment: false }],
  });
});
it.each([
  { id: 8 },
  { app_id: 456 },
  { target_id: 5 },
  { repository_selection: 'all' },
  { suspended_at: '2026-12-01' },
  { target_type: 'User', account: { ...user, id: 6 } },
])('denies an ineligible installation %o', async (patch) => {
  const calls = provider(patch);
  await expect(verifyGithubInstallation(input)).rejects.toThrow('GitHub verification failed');
  expect(calls).toHaveBeenLastCalledWith(
    'https://api.github.com/applications/client/token',
    expect.objectContaining({ method: 'DELETE' }),
  );
});
it.each([{ role: 'member' }, { state: 'pending' }, { organization: { id: 99 } }])(
  'rejects invalid organization authority %o',
  async (member) => {
    provider({}, member);
    await expect(verifyGithubInstallation(input)).rejects.toThrow('GitHub verification failed');
  },
);
it('rejects truncated and empty inventories', async () => {
  provider({}, {}, [repo], 2);
  await expect(verifyGithubInstallation(input)).rejects.toThrow();
  provider({}, {}, []);
  await expect(verifyGithubInstallation(input)).rejects.toThrow();
});
