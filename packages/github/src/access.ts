import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import type { CheckOutcome } from '@onleash/shared';
import { GithubError, githubJson, type Fetch } from './http.js';

export const accessMethod = 'github_app_installation';
const allowed: Record<string, string> = { contents: 'read', metadata: 'read' };

export interface Installation {
  id: number;
  suspended_at: string | null;
  permissions: Record<string, string>;
  repository_selection: 'all' | 'selected';
  account: { login: string } | null;
}
export interface RepoToken {
  token: string;
  expires_at: string;
}
/** The App-authenticated calls onleash makes. Injectable for tests. */
export interface GithubAppApi {
  getInstallation(installationId: number, signal?: AbortSignal): Promise<Installation>;
  createRepoToken(installationId: number, repo: string, signal?: AbortSignal): Promise<RepoToken>;
  readRepo(token: string, fullName: string, signal?: AbortSignal): Promise<void>;
}

/** Real API over fetch. The private key, JWTs and tokens are never logged or returned in outcomes. */
export function createGithubAppApi(input: {
  appId: string;
  privateKey: string | KeyObject;
  fetch?: Fetch;
}): GithubAppApi {
  if (!/^\d+$/.test(input.appId)) throw new Error('GITHUB_APP_ID must be numeric');
  const key =
    typeof input.privateKey === 'string' ? createPrivateKey(input.privateKey) : input.privateKey;
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const jwt = () => {
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iss: input.appId, iat: now - 60, exp: now + 300 })}`;
    return `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), key).toString('base64url')}`;
  };
  const options = (signal?: AbortSignal) => ({
    ...(input.fetch ? { fetch: input.fetch } : {}),
    ...(signal ? { signal } : {}),
  });
  return {
    getInstallation: (id, signal) =>
      githubJson<Installation>(
        `https://api.github.com/app/installations/${id}`,
        { token: jwt() },
        options(signal),
      ),
    createRepoToken: (id, repo, signal) =>
      githubJson<RepoToken>(
        `https://api.github.com/app/installations/${id}/access_tokens`,
        {
          token: jwt(),
          body: { repositories: [repo.split('/')[1]], permissions: { ...allowed } },
        },
        options(signal),
      ),
    readRepo: async (token, fullName, signal) => {
      await githubJson(`https://api.github.com/repos/${fullName}`, { token }, options(signal));
    },
  };
}

const outcome = (
  result: 'failed' | 'unavailable',
  reason: string,
  observedAt = new Date(),
): CheckOutcome => ({
  result,
  method: accessMethod,
  observed_at: observedAt.toISOString(),
  detail: { reason },
});

function classify(error: unknown): CheckOutcome {
  if (error instanceof GithubError && error.rateLimited)
    return outcome('unavailable', 'github_rate_limited');
  if (error instanceof GithubError && error.status && error.status < 500 && error.status !== 429)
    // 401 here means onleash's own App credentials are wrong, not the participant's installation.
    return error.status === 401
      ? outcome('unavailable', 'github_app_auth_failed')
      : outcome('failed', `github_http_${error.status}`);
  if (error instanceof DOMException && error.name === 'AbortError') throw error;
  return outcome('unavailable', 'github_unreachable');
}

/**
 * Verifies that an installation is active, holds only read access to contents and metadata,
 * includes the requested repository, and can mint a token narrowed to it that reads it.
 */
export async function checkGithubAccess(
  api: GithubAppApi,
  input: { installationId: number; repo: string },
  options: { signal?: AbortSignal; now?: () => Date } = {},
): Promise<CheckOutcome> {
  const now = options.now ?? (() => new Date());
  const [owner] = input.repo.split('/');
  try {
    const installation = await api.getInstallation(input.installationId, options.signal);
    if (installation.suspended_at) return outcome('failed', 'installation_suspended', now());
    if (installation.account?.login.toLowerCase() !== owner?.toLowerCase())
      return outcome('failed', 'installation_account_mismatch', now());
    const permissions = installation.permissions ?? {};
    if (
      Object.entries(permissions).some(([name, level]) => allowed[name] !== level) ||
      permissions.contents !== 'read'
    )
      return outcome('failed', 'installation_permissions_not_read_only', now());
    const credential = await api.createRepoToken(input.installationId, input.repo, options.signal);
    await api.readRepo(credential.token, input.repo, options.signal);
    return {
      result: 'verified',
      method: accessMethod,
      observed_at: now().toISOString(),
      evidence: [
        { kind: 'github_installation', ref: String(input.installationId) },
        { kind: 'github_repository', ref: input.repo },
      ],
      detail: {
        permissions,
        repository_selection: installation.repository_selection,
      },
    };
  } catch (error) {
    return classify(error);
  }
}

/** A short-lived token limited to one repository with read access, for agent tools. Never log it. */
export function getRepoToken(
  api: GithubAppApi,
  input: { installationId: number; repo: string },
  signal?: AbortSignal,
): Promise<RepoToken> {
  return api.createRepoToken(input.installationId, input.repo, signal);
}
