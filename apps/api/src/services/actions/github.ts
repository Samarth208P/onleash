import type { installationBudget } from './budget.js';
import { sign } from 'node:crypto';
import { z } from 'zod';
import { isResearchResource } from '@leash/shared';

export interface Target {
  id: string;
  action: 'github:repo' | 'github:issue' | 'github:comment';
  repo: string;
  issue: number | null;
  body: string | null;
}
export function configuration() {
  const {
    ONLEASH_ACTIONS_ENABLED,
    ONLEASH_GITHUB_APP_ID: app,
    ONLEASH_GITHUB_PRIVATE_KEY: key,
  } = process.env;
  if (
    ONLEASH_ACTIONS_ENABLED === 'true' &&
    app &&
    /^[1-9]\d*$/.test(app) &&
    (key || process.env.LEASH_EXTERNAL_WORKER === 'true')
  )
    return {
      app,
      key: key?.replace(/\\n/g, '\n'),
    };
}
// Carry only scheduling information across the adapter boundary.
export class TransientGithubError extends Error {
  constructor(readonly minimumDelayMs = 0) {
    super('Temporary GitHub failure');
  }
}

async function checkResponse(res: Response, budget?: ReturnType<typeof installationBudget>) {
  const after = res.headers.get('retry-after');
  const exhausted = res.headers.get('x-ratelimit-remaining') === '0';
  const limited = res.status === 429 || (res.status === 403 && (after !== null || exhausted));
  const temporary = [408, 500, 502, 503, 504].includes(res.status);
  if (res.ok && !exhausted && after === null) return;
  const reset = exhausted ? Number(res.headers.get('x-ratelimit-reset')) * 1000 - Date.now() : 0;
  const delay =
    after === null
      ? 0
      : /^\d+$/.test(after)
        ? Number(after) * 1000
        : Date.parse(after) - Date.now();
  const minimum = Math.max(
    0,
    Number.isFinite(reset) ? reset : 0,
    Number.isFinite(delay) ? delay : 0,
  );
  const wait = minimum || (limited || exhausted ? 60000 : 0);
  if (wait > 0) await budget?.defer(wait);
  if (res.ok) return;
  if (!limited && !temporary) throw Error('GitHub request failed');
  throw new TransientGithubError(wait);
}
const numeric = z.number().int().positive().safe();
const api = 'https://api.github.com';
export async function executeGithub(
  target: Target & { installation: string },
  reconcile: boolean,
  beforePost: () => Promise<boolean>,
  budget?: ReturnType<typeof installationBudget>,
) {
  const cfg = configuration();
  if (!cfg?.key || !isResearchResource('github:' + target.repo))
    throw Error('Invalid installation');
  const { app, key } = cfg;
  const [boundApp, installation, , repositoryId] = target.installation.split(':');
  if (boundApp !== app || !installation || !/^[1-9]\d*$/.test(installation))
    throw Error('Invalid installation');
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const data =
    encode({ alg: 'RS256', typ: 'JWT' }) +
    '.' +
    encode({ iss: app, iat: now - 60, exp: now + 300 });
  const jwt = data + '.' + sign('RSA-SHA256', Buffer.from(data), key).toString('base64url');
  const signal = AbortSignal.timeout(25000);
  const cancelled = Symbol('publication cancelled');
  async function request(
    path: string,
    credential: string,
    payload?: object,
    pagination?: { more: boolean },
    authorize?: () => Promise<boolean>,
  ): Promise<unknown> {
    const wait = await budget?.reserve();
    if (wait) throw new TransientGithubError(wait);
    if (authorize && !(await authorize())) return cancelled;
    const res = await fetch(api + path, {
      signal,
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + credential,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      ...(payload ? { method: 'POST', body: JSON.stringify(payload) } : {}),
    }).catch(() => {
      throw new TransientGithubError();
    });
    if (!res.ok) await res.body?.cancel().catch(() => {});
    await checkResponse(res, budget);
    if (pagination) pagination.more = /rel="next"/i.test(res.headers.get('link') ?? '');
    // A body can fail after successful headers. Only transport failures are retryable.
    const reader = res.body?.getReader();
    if (!reader) throw Error('Missing GitHub response');
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = '',
      bytes = 0;
    for (;;) {
      const chunk = await reader.read().catch(() => {
        throw new TransientGithubError();
      });
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 8 * 1024 * 1024) {
        await reader.cancel().catch(() => {});
        throw Error('GitHub response too large');
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  }
  const write = target.action === 'github:comment' && !reconcile;
  const { token } = z.object({ token: z.string().min(1) }).parse(
    await request('/app/installations/' + installation + '/access_tokens', jwt, {
      repositories: [target.repo.split('/')[1]],
      permissions:
        target.action === 'github:repo'
          ? { metadata: 'read' }
          : { issues: write ? 'write' : 'read' },
    }),
  );
  const base = '/repos/' + target.repo;
  const url = 'https://github.com/' + target.repo;
  const repo = z
    .object({
      id: numeric,
      archived: z.literal(false),
      disabled: z.literal(false),
      has_issues: z.boolean(),
      full_name: z.string(),
      description: z.string().nullable(),
    })
    .parse(await request(base, token));
  if (
    String(repo.id) !== repositoryId ||
    repo.full_name !== target.repo ||
    (target.action !== 'github:repo' && !repo.has_issues)
  )
    throw Error('Repository mismatch');
  if (target.action === 'github:repo') return { id: repo.id, url, description: repo.description };
  const issuePath = base + '/issues/' + target.issue;
  const issue = z
    .object({
      id: numeric,
      number: numeric,
      title: z.string(),
      pull_request: z.undefined().optional(),
    })
    .parse(await request(issuePath, token));
  if (issue.number !== target.issue) throw Error('Issue mismatch');
  const issueUrl = url + '/issues/' + issue.number;
  if (target.action === 'github:issue') return { id: issue.id, url: issueUrl, title: issue.title };
  const body = target.body + '\n\n<!-- onleash:' + target.id + ' -->';
  const comment = z.object({
    id: numeric,
    body: z.literal(body),
    issue_url: z.string().refine((v) => v.toLowerCase() === (api + issuePath).toLowerCase()),
    performed_via_github_app: z.object({ id: z.literal(Number(app)) }),
  });
  let id: number;
  if (reconcile) {
    const matches: number[] = [];
    const pagination = { more: false };
    for (let page = 1; page <= 10; page++) {
      const comments = z
        .array(z.unknown())
        .max(100)
        .parse(
          await request(
            issuePath + '/comments?per_page=100&page=' + page,
            token,
            undefined,
            pagination,
          ),
        );
      for (const value of comments) {
        const match = comment.safeParse(value);
        if (match.success) matches.push(match.data.id);
      }
      if (!pagination.more || matches.length > 1) break;
    }
    if (pagination.more || matches.length !== 1) throw Error('Outcome unresolved');
    id = matches[0]!;
  } else {
    signal.throwIfAborted();
    const published = await request(
      issuePath + '/comments',
      token,
      { body },
      undefined,
      beforePost,
    );
    if (published === cancelled) return null;
    id = comment.parse(published).id;
  }
  const check = comment.parse(await request(base + '/issues/comments/' + id, token));
  if (check.id !== id) throw Error('Comment mismatch');
  return { id, url: issueUrl + '#issuecomment-' + id };
}
