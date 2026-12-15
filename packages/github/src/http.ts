export type Fetch = typeof globalThis.fetch;

/** A GitHub HTTP failure. `status` is absent for network errors and timeouts. */
export class GithubError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly rateLimited = false,
  ) {
    super(message);
    this.name = 'GithubError';
  }
}

export const apiVersion = '2026-03-10';

export async function githubJson<T>(
  url: string,
  init: { token?: string; method?: string; body?: unknown; headers?: Record<string, string> },
  options: { fetch?: Fetch; signal?: AbortSignal } = {},
): Promise<T> {
  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(15_000)])
    : AbortSignal.timeout(15_000);
  let response: Response;
  try {
    response = await (options.fetch ?? globalThis.fetch)(url, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': apiVersion,
        'User-Agent': 'onleash',
        ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      signal,
      redirect: 'error',
    });
  } catch {
    options.signal?.throwIfAborted();
    throw new GithubError('GitHub request failed');
  }
  // Never include response bodies in errors: they may echo credentials.
  if (!response.ok) {
    const rateLimited =
      response.status === 429 ||
      (response.status === 403 &&
        (response.headers.get('x-ratelimit-remaining') === '0' ||
          response.headers.has('retry-after')));
    await response.body?.cancel();
    throw new GithubError(`GitHub returned HTTP ${response.status}`, response.status, rateLimited);
  }
  if (response.status === 204) return undefined as T;
  // Installation inventories may be sizeable; cap the stream instead of trusting Content-Length.
  if (!response.body) throw new GithubError('GitHub response unavailable');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 1024 * 1024) throw new GithubError('GitHub response exceeds size limit');
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T;
  } finally {
    await reader.cancel();
  }
}
