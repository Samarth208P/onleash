import { GithubError, githubJson, type Fetch } from './http.js';

export interface OauthClient {
  clientId: string;
  clientSecret: string;
}
export interface Installer {
  githubUserId: number;
  githubLogin: string;
}

export interface RepositoryInstaller extends Installer {
  installationId: number;
}

type Options = { fetch?: Fetch; signal?: AbortSignal };
type AuthorizationCode = { code: string; codeVerifier?: string; redirectUri?: string };

/** OAuth tokens live only for this lookup and are revoked even when inspection fails. */
export async function withUserToken<T>(
  input: AuthorizationCode,
  client: OauthClient,
  options: Options,
  inspect: (token: string, user: Installer) => Promise<T>,
): Promise<T> {
  const exchanged = await githubJson<{ access_token?: string; error?: string }>(
    'https://github.com/login/oauth/access_token',
    {
      body: {
        client_id: client.clientId,
        client_secret: client.clientSecret,
        code: input.code,
        ...(input.codeVerifier ? { code_verifier: input.codeVerifier } : {}),
        ...(input.redirectUri ? { redirect_uri: input.redirectUri } : {}),
      },
      headers: { Accept: 'application/json' },
    },
    options,
  );
  const token = exchanged.access_token;
  if (typeof token !== 'string' || !token)
    throw new GithubError('GitHub OAuth code exchange was rejected', 401);
  try {
    const user = await githubJson<{ id: number; login: string }>(
      'https://api.github.com/user',
      { token },
      options,
    );
    if (
      !Number.isSafeInteger(user.id) ||
      user.id <= 0 ||
      typeof user.login !== 'string' ||
      !user.login ||
      user.login.length > 100
    )
      throw new GithubError('GitHub user identity was unavailable');
    return await inspect(token, { githubUserId: user.id, githubLogin: user.login });
  } finally {
    await githubJson(
      `https://api.github.com/applications/${encodeURIComponent(client.clientId)}/token`,
      {
        method: 'DELETE',
        body: { access_token: token },
        headers: {
          Authorization: `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString('base64')}`,
        },
      },
      { ...(options.fetch ? { fetch: options.fetch } : {}) },
    ).catch(() => {});
  }
}

/**
 * Exchanges the one-time OAuth code from an installation callback and confirms that the returning
 * GitHub user can see the installation. The user token is used here only, then revoked.
 * Returns null when the user cannot see the installation.
 */
export async function confirmInstaller(
  input: { code: string; installationId: number },
  client: OauthClient,
  options: Options = {},
): Promise<Installer | null> {
  return withUserToken(input, client, options, async (token, user) => {
    // An installer sees at most a few installations of one App; stop after ten pages.
    for (let page = 1; page <= 10; page++) {
      const result = await githubJson<{ total_count: number; installations: { id: number }[] }>(
        `https://api.github.com/user/installations?per_page=100&page=${page}`,
        { token },
        options,
      );
      if (result.installations.some((item) => item.id === input.installationId)) return user;
      if (result.installations.length < 100) break;
    }
    return null;
  });
}

/** Direct user authorization for an existing installation, bound to the trusted request repo. */
export async function confirmRepositoryInstaller(
  input: { code: string; codeVerifier: string; redirectUri: string; repo: string },
  client: OauthClient,
  supplied: Options = {},
): Promise<RepositoryInstaller | null> {
  if (
    !/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(input.repo) ||
    !/^[A-Za-z0-9_-]{43}$/.test(input.codeVerifier)
  )
    throw new GithubError('Invalid repository authorization input');
  const options = { ...supplied, signal: supplied.signal ?? AbortSignal.timeout(20_000) };
  const owner = input.repo.split('/')[0]!.toLowerCase();
  return withUserToken(input, client, options, async (token, user) => {
    for (let page = 1; page <= 10; page++) {
      const result = await githubJson<{
        installations: {
          id: number;
          account: { login: string } | null;
          suspended_at?: string | null;
        }[];
      }>(`https://api.github.com/user/installations?per_page=100&page=${page}`, { token }, options);
      for (const installation of result.installations) {
        if (
          installation.account?.login.toLowerCase() !== owner ||
          installation.suspended_at ||
          !Number.isSafeInteger(installation.id) ||
          installation.id <= 0
        )
          continue;
        // Seeing an installation alone is insufficient: this user must see the exact repository.
        for (let repoPage = 1; repoPage <= 10; repoPage++) {
          const inventory = await githubJson<{ repositories: { full_name: string }[] }>(
            `https://api.github.com/user/installations/${installation.id}/repositories?per_page=100&page=${repoPage}`,
            { token },
            options,
          );
          if (
            inventory.repositories.some(
              (repo) => repo.full_name.toLowerCase() === input.repo.toLowerCase(),
            )
          )
            return { ...user, installationId: installation.id };
          if (inventory.repositories.length < 100) break;
        }
      }
      if (result.installations.length < 100) break;
    }
    return null;
  });
}
