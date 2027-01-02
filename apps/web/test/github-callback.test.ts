import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { signStartState, verifyInstallState } from '@leash/github';
import {
  handleGithubCallback,
  startInstall,
  startAuthorization,
  githubInstallConfig,
  type CallbackDeps,
} from '../src/lib/participant/github';

const config = {
  slug: 'leash-test',
  clientId: 'cid',
  clientSecret: 'csecret',
  stateSecret: 's'.repeat(32),
  callbackUrl: 'http://127.0.0.1:3000/github/callback',
};
const token = 'A'.repeat(43);
const requestId = '00000000-0000-4000-8000-000000000001';

function callback(query: Record<string, string>, cookieHeader?: string) {
  const url = new URL('http://127.0.0.1:3000/github/callback');
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return new Request(url, { headers: cookieHeader ? { cookie: cookieHeader } : {} });
}
function started() {
  const start = startInstall({ token, requestId }, config, false);
  const state = new URL(start.url).searchParams.get('state')!;
  return { state, cookie: `other=1; ${start.cookie.name}=${start.cookie.value}` };
}
function deps(overrides: Partial<CallbackDeps> = {}): CallbackDeps {
  return {
    config,
    confirm: async () => ({ githubUserId: 9, githubLogin: 'octo' }),
    participant: async () => ({
      ok: true,
      data: {
        request_id: requestId,
        state: 'participant_action_required',
        checks: ['operator_consent', 'github_access'],
        remaining: ['github_access'],
        resource_scope: { repo: 'onleash/research', permissions: ['contents:read'] },
      },
    }),
    submit: async () => ({
      ok: true,
      data: { check: { result: 'verified', observed_at: new Date().toISOString() } },
    }),
    secure: false,
    ...overrides,
  };
}
const location = (response: Response) => new URL(response.headers.get('location')!);

describe('GitHub install start', () => {
  it('keeps the setup token out of the GitHub URL', () => {
    const start = startInstall({ token, requestId }, config, true);
    expect(start.url).toMatch(
      /^https:\/\/github\.com\/apps\/leash-test\/installations\/new\?state=/,
    );
    expect(start.url).not.toContain(token);
    expect(start.cookie.header).toContain('HttpOnly');
    expect(start.cookie.header).toContain('Secure');
  });

  it('uses configured canonical origin and refuses unsafe callback configuration', () => {
    const env = {
      GITHUB_APP_SLUG: config.slug,
      GITHUB_APP_CLIENT_ID: config.clientId,
      GITHUB_APP_CLIENT_SECRET: config.clientSecret,
      LEASH_GITHUB_STATE_SECRET: config.stateSecret,
      LEASH_WEB_URL: 'https://web.example',
    };
    expect(githubInstallConfig(env)?.callbackUrl).toBe('https://web.example/github/callback');
    for (const LEASH_WEB_URL of [
      'http://remote.example',
      'https://user:secret@web.example',
      'https://web.example/path',
      'https://web.example?query=1',
    ])
      expect(() => githubInstallConfig({ ...env, LEASH_WEB_URL })).toThrow();
    expect(githubInstallConfig({ ...env, LEASH_WEB_URL: '' })).toBeNull();
  });
});

describe('GitHub existing installation authorization', () => {
  function authorized() {
    const start = startAuthorization({ token, requestId }, config, true);
    return {
      start,
      state: new URL(start.url).searchParams.get('state')!,
      cookie: `${start.cookie.name}=${start.cookie.value}`,
    };
  }
  const confirmRepository = () =>
    vi.fn(async () => ({ installationId: 42, githubUserId: 9, githubLogin: 'octo' }));

  it('uses S256 PKCE and keeps setup token, verifier and client secret out of the GitHub URL', () => {
    const { start } = authorized();
    const url = new URL(start.url);
    const [storedToken, verifier] = start.cookie.value.split('.');
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(url.searchParams.get('redirect_uri')).toBe(config.callbackUrl);
    expect(url.searchParams.get('client_id')).toBe(config.clientId);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(verifier!).digest('base64url'),
    );
    expect(storedToken).toBe(token);
    for (const secret of [token, verifier!, config.clientSecret])
      expect(start.url).not.toContain(secret);
    expect(start.cookie.header).toContain('HttpOnly; SameSite=Lax; Max-Age=900; Secure');
  });

  it('selects the installation from the trusted request repo and preserves the verified-state contract', async () => {
    const { start, state, cookie } = authorized();
    const confirm = confirmRepository(),
      submit = vi.fn(deps().submit);
    const response = await handleGithubCallback(
      callback(
        { state, code: 'real-code', installation_id: '999', repo: 'attacker/other' },
        cookie,
      ),
      deps({ confirmRepository: confirm, submit }),
    );
    expect(location(response).searchParams.get('github')).toBe('verified');
    expect(confirm).toHaveBeenCalledWith({
      code: 'real-code',
      codeVerifier: start.cookie.value.split('.')[1],
      redirectUri: config.callbackUrl,
      repo: 'onleash/research',
    });
    const [sentToken, body] = submit.mock.calls[0]!;
    expect(sentToken).toBe(token);
    expect(body.installation_id).toBe(42);
    const expectedStart = verifyInstallState(state, 'start', config.stateSecret)!;
    expect(verifyInstallState(body.state, 'verified', config.stateSecret)).toMatchObject({
      requestId,
      nonce: expectedStart.nonce,
      installationId: 42,
      githubUserId: 9,
      githubLogin: 'octo',
    });
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
  });

  it.each(['wrong_request', 'missing_consent', 'not_requested', 'closed', 'unavailable'])(
    'refuses %s participant context before exchanging a code',
    async (reason) => {
      const { state, cookie } = authorized();
      const confirm = confirmRepository(),
        submit = vi.fn(deps().submit);
      const participant: NonNullable<CallbackDeps['participant']> = async () => {
        const view = await deps().participant!(token);
        if (!view.ok) return view;
        if (reason === 'unavailable')
          return {
            ok: false,
            status: 503,
            code: 'api_unreachable',
            message: 'private-provider-text',
          };
        if (reason === 'wrong_request')
          view.data.request_id = '00000000-0000-4000-8000-000000000002';
        if (reason === 'missing_consent') view.data.remaining.push('operator_consent');
        if (reason === 'not_requested') view.data.checks = ['operator_consent'];
        if (reason === 'closed') view.data.state = 'completed';
        return view;
      };
      const response = await handleGithubCallback(
        callback({ state, code: 'c' }, cookie),
        deps({ participant, confirmRepository: confirm, submit }),
      );
      expect(location(response).searchParams.get('github')).toBe('api_error');
      expect(confirm).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
    },
  );

  it('rejects malformed verifier cookies without exchanging or posting', async () => {
    const { start, state } = authorized();
    const confirm = confirmRepository();
    for (const value of [token + '.short', start.cookie.value + '.extra']) {
      const response = await handleGithubCallback(
        callback({ state, code: 'c' }, `${start.cookie.name}=${value}`),
        deps({ confirmRepository: confirm }),
      );
      expect(response.status).toBe(400);
    }
    expect(confirm).not.toHaveBeenCalled();
  });

  it('keeps inaccessible repositories unverified and sanitizes provider failures', async () => {
    const { state, cookie } = authorized();
    const submit = vi.fn(deps().submit);
    const missing = await handleGithubCallback(
      callback({ state, code: 'c' }, cookie),
      deps({ confirmRepository: async () => null, submit }),
    );
    expect(location(missing).searchParams.get('github')).toBe('not_installed');
    const failed = await handleGithubCallback(
      callback({ state, code: 'c' }, cookie),
      deps({
        confirmRepository: async () => {
          throw Error('SECRET token private provider body');
        },
        submit,
      }),
    );
    expect(location(failed).searchParams.get('github')).toBe('github_unreachable');
    expect(JSON.stringify([...failed.headers])).not.toContain('SECRET');
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('GitHub callback', () => {
  it.each(['state', 'code', 'installation_id', 'setup_action', 'error'])(
    'rejects ambiguous or unsuccessful responses involving %s before contacting GitHub',
    async (key) => {
      const { state, cookie } = started();
      const url = new URL(config.callbackUrl);
      url.search = new URLSearchParams({
        state,
        code: 'c',
        installation_id: '42',
        setup_action: 'install',
      }).toString();
      url.searchParams.append(key, 'conflict');
      const confirm = vi.fn(deps().confirm!);
      const submit = vi.fn(deps().submit);
      const response = await handleGithubCallback(
        new Request(url, { headers: { cookie } }),
        deps({ confirm, submit }),
      );
      expect(response.status).toBe(400);
      expect(response.headers.has('location')).toBe(false);
      expect(confirm).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
    },
  );

  it('uses the configured web origin for the private setup link behind a proxy', async () => {
    const { state, cookie } = started();
    const response = await handleGithubCallback(
      callback({ state, code: 'c', installation_id: '42' }, cookie),
      deps({ config: { ...config, callbackUrl: 'https://web.example/github/callback' } }),
    );
    expect(location(response).origin).toBe('https://web.example');
  });

  it('confirms the installer, posts a verified state and returns to the setup page', async () => {
    const { state, cookie } = started();
    const submit = vi.fn(deps().submit);
    const response = await handleGithubCallback(
      callback({ state, code: 'c', installation_id: '42', setup_action: 'install' }, cookie),
      deps({ submit }),
    );
    expect(response.status).toBe(303);
    expect(location(response).pathname).toBe(`/participant/${token}`);
    expect(location(response).searchParams.get('github')).toBe('verified');
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
    const [sentToken, body] = submit.mock.calls[0]!;
    expect(sentToken).toBe(token);
    expect(body.installation_id).toBe(42);
    expect(verifyInstallState(body.state, 'verified', config.stateSecret)).toMatchObject({
      requestId,
      installationId: 42,
      githubUserId: 9,
    });
  });

  it('refuses a state this browser did not start', async () => {
    const { state } = started();
    const response = await handleGithubCallback(
      callback({ state, code: 'c', installation_id: '42' }, 'other=1'),
      deps(),
    );
    expect(response.status).toBe(400);
  });

  it('refuses forged or expired states', async () => {
    const forged = signStartState({ requestId }, 'x'.repeat(32)).token;
    expect((await handleGithubCallback(callback({ state: forged }), deps())).status).toBe(400);
    expect((await handleGithubCallback(callback({}), deps({ config: null }))).status).toBe(503);
  });

  it.each([
    [{ setup_action: 'request' }, {}, 'requested'],
    [{}, {}, 'incomplete'],
    [{ code: 'c', installation_id: '42' }, { confirm: async () => null }, 'not_yours'],
    [
      { code: 'c', installation_id: '42' },
      { confirm: async () => Promise.reject(new Error('down')) },
      'github_unreachable',
    ],
    [
      { code: 'c', installation_id: '42' },
      {
        submit: async () =>
          ({ ok: false, status: 503, code: 'adapter_unavailable', message: 'x' }) as const,
      },
      'api_error',
    ],
  ])('reports %j as a status', async (query, overrides, status) => {
    const { state, cookie } = started();
    const response = await handleGithubCallback(
      callback({ state, ...query }, cookie),
      deps(overrides as Partial<CallbackDeps>),
    );
    expect(location(response).searchParams.get('github')).toBe(status);
  });
});
