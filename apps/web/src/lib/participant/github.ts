import { createHash, randomBytes } from 'node:crypto';
import {
  confirmInstaller,
  confirmRepositoryInstaller,
  signStartState,
  signVerifiedState,
  verifyInstallState,
  type Installer,
  type RepositoryInstaller,
} from '@leash/github';
import type { ApiResult, CheckResponse, ParticipantView } from './schema';
import { setupTokenPattern } from './schema';

/**
 * Server-only GitHub App installation flow. The setup token never goes to GitHub: it waits in an
 * HttpOnly cookie keyed by the state's one-time nonce, and only the signed state travels.
 */
export interface GithubInstallConfig {
  slug: string;
  clientId: string;
  clientSecret: string;
  stateSecret: string;
  callbackUrl: string;
}

export function githubInstallConfig(
  env: Record<string, string | undefined> = process.env,
): GithubInstallConfig | null {
  const slug = env.GITHUB_APP_SLUG;
  const clientId = env.GITHUB_APP_CLIENT_ID;
  const clientSecret = env.GITHUB_APP_CLIENT_SECRET;
  const stateSecret = env.LEASH_GITHUB_STATE_SECRET;
  const webUrl = env.LEASH_WEB_URL;
  if (!slug || !clientId || !clientSecret || !stateSecret || !webUrl) return null;
  if (!/^[a-z0-9-]{1,100}$/.test(slug) || Buffer.byteLength(stateSecret) < 32)
    throw new Error('Invalid GitHub App configuration');
  const origin = new URL(webUrl);
  if (
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    origin.pathname !== '/' ||
    !(
      origin.protocol === 'https:' ||
      (origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))
    )
  )
    throw new Error('Invalid GitHub callback origin');
  return {
    slug,
    clientId,
    clientSecret,
    stateSecret,
    callbackUrl: new URL('/github/callback', origin).toString(),
  };
}

export const cookiePrefix = 'leash_gh_';
const cookieMaxAge = 15 * 60;

function cookie(name: string, value: string, maxAge: number, secure: boolean) {
  return [
    `${name}=${value}`,
    'Path=/github/callback',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

/** Builds the GitHub install URL and the cookie that remembers which setup link started it. */
export function startInstall(
  input: { token: string; requestId: string },
  config: GithubInstallConfig,
  secure: boolean,
) {
  if (!setupTokenPattern.test(input.token)) throw new Error('Invalid setup token');
  const { token, state } = signStartState({ requestId: input.requestId }, config.stateSecret);
  return {
    url: `https://github.com/apps/${config.slug}/installations/new?state=${encodeURIComponent(token)}`,
    cookie: {
      name: `${cookiePrefix}${state.nonce}`,
      value: input.token,
      maxAge: cookieMaxAge,
      header: cookie(`${cookiePrefix}${state.nonce}`, input.token, cookieMaxAge, secure),
    },
  };
}

/** Existing installations need user authorization independently from installation settings. */
export function startAuthorization(
  input: { token: string; requestId: string },
  config: GithubInstallConfig,
  secure: boolean,
) {
  if (!setupTokenPattern.test(input.token)) throw new Error('Invalid setup token');
  const { token: stateToken, state } = signStartState(
    { requestId: input.requestId },
    config.stateSecret,
  );
  const verifier = randomBytes(32).toString('base64url');
  const url = new URL('https://github.com/login/oauth/authorize');
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.callbackUrl,
    state: stateToken,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  }).toString();
  // The legacy install cookie is a 43-character setup token. A dot separates the
  // direct-authorization token and verifier; neither value leaves this HttpOnly cookie.
  const value = `${input.token}.${verifier}`;
  const name = `${cookiePrefix}${state.nonce}`;
  return {
    url: url.toString(),
    cookie: {
      name,
      value,
      maxAge: cookieMaxAge,
      header: cookie(name, value, cookieMaxAge, secure),
    },
  };
}

export type CallbackStatus =
  | 'verified'
  | 'failed'
  | 'unavailable'
  | 'requested'
  | 'incomplete'
  | 'not_yours'
  | 'not_installed'
  | 'github_unreachable'
  | 'api_error';
export const callbackStatuses: readonly CallbackStatus[] = [
  'verified',
  'failed',
  'unavailable',
  'requested',
  'incomplete',
  'not_yours',
  'not_installed',
  'github_unreachable',
  'api_error',
];

export interface CallbackDeps {
  config: GithubInstallConfig | null;
  confirm?: (input: { code: string; installationId: number }) => Promise<Installer | null>;
  confirmRepository?: (input: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    repo: string;
  }) => Promise<RepositoryInstaller | null>;
  participant?: (
    token: string,
  ) => Promise<
    ApiResult<
      Pick<ParticipantView, 'request_id' | 'resource_scope' | 'checks' | 'remaining' | 'state'>
    >
  >;
  submit: (
    token: string,
    body: { installation_id: number; state: string },
  ) => Promise<ApiResult<CheckResponse>>;
  secure: boolean;
}

function readCookie(header: string | null, name: string) {
  for (const part of header?.split(';') ?? []) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return undefined;
}
const page = (status: number, text: string) =>
  new Response(text, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });

/** Handles GitHub's return after installation with user authorization. */
export async function handleGithubCallback(request: Request, deps: CallbackDeps) {
  const config = deps.config;
  if (!config) return page(503, 'GitHub installation is not set up on this onleash server.');
  const params = new URL(request.url).searchParams;
  if (
    params.has('error') ||
    ['state', 'code', 'installation_id', 'setup_action'].some(
      (key) => params.getAll(key).length > 1,
    )
  )
    return page(400, 'GitHub authorization did not complete. Start again from your setup link.');
  const state = verifyInstallState(params.get('state') ?? '', 'start', config.stateSecret);
  if (!state)
    return page(400, 'This GitHub link expired or is invalid. Start again from your setup link.');
  const cookieName = `${cookiePrefix}${state.nonce}`;
  const value = readCookie(request.headers.get('cookie'), cookieName);
  const parts = value?.split('.') ?? [];
  const token = parts[0];
  const verifier = parts.length === 2 ? parts[1] : undefined;
  if (
    !token ||
    !setupTokenPattern.test(token) ||
    parts.length > 2 ||
    (parts.length === 2 && (!verifier || !/^[A-Za-z0-9_-]{43}$/.test(verifier)))
  )
    return page(
      400,
      'This browser did not start this installation. Open your setup link and start again.',
    );

  const status = await (async (): Promise<CallbackStatus> => {
    if (!verifier && params.get('setup_action') === 'request') return 'requested';
    const code = params.get('code');
    let installationId = Number(params.get('installation_id'));
    if (!code || code.length > 512) return 'incomplete';
    let installer: Installer | null;
    try {
      if (verifier) {
        const view = await deps.participant?.(token);
        if (
          !view?.ok ||
          view.data.request_id !== state.requestId ||
          view.data.state !== 'participant_action_required' ||
          !view.data.checks.includes('github_access') ||
          view.data.remaining.includes('operator_consent')
        )
          return 'api_error';
        const confirm =
          deps.confirmRepository ?? ((input) => confirmRepositoryInstaller(input, config));
        const selected = await confirm({
          code,
          codeVerifier: verifier,
          redirectUri: config.callbackUrl,
          repo: view.data.resource_scope.repo,
        });
        if (!selected) return 'not_installed';
        installationId = selected.installationId;
        installer = selected;
      } else {
        if (!Number.isSafeInteger(installationId) || installationId <= 0) return 'incomplete';
        const confirm = deps.confirm ?? ((input) => confirmInstaller(input, config));
        installer = await confirm({ code, installationId });
      }
    } catch {
      return 'github_unreachable';
    }
    if (!installer) return 'not_yours';
    const verified = signVerifiedState(
      {
        requestId: state.requestId,
        nonce: state.nonce,
        installationId,
        githubUserId: installer.githubUserId,
        githubLogin: installer.githubLogin,
      },
      config.stateSecret,
    );
    let result: ApiResult<CheckResponse>;
    try {
      result = await deps.submit(token, { installation_id: installationId, state: verified });
    } catch {
      return 'api_error';
    }
    if (!result.ok) return 'api_error';
    const outcome = result.data.check.result;
    return outcome === 'verified' ? 'verified' : outcome === 'failed' ? 'failed' : 'unavailable';
  })();

  return new Response(null, {
    status: 303,
    headers: {
      location: new URL(`/participant/${token}?github=${status}`, config.callbackUrl).toString(),
      'set-cookie': cookie(cookieName, '', 0, deps.secure),
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    },
  });
}
