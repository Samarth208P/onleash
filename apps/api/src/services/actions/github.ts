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
    ONLEASH_GITHUB_INSTALLATION_ID: installation,
    ONLEASH_GITHUB_PRIVATE_KEY: key,
    ONLEASH_GITHUB_ORGANIZATION_ID: org,
  } = process.env;
  if (
    ONLEASH_ACTIONS_ENABLED === 'true' &&
    app &&
    installation &&
    /^\d+$/.test(app) &&
    /^\d+$/.test(installation) &&
    (key || process.env.LEASH_EXTERNAL_WORKER === 'true') &&
    org &&
    z.string().uuid().safeParse(org).success
  )
    return {
      app,
      installation,
      key: key?.replace(/\\n/g, '\n'),
      org,
      binding: app + ':' + installation,
    };
}
// Carry only scheduling information across the adapter boundary.
export class TransientGithubError extends Error {
  constructor(readonly minimumDelayMs = 0) {
    super('Temporary GitHub failure');
  }
}

function checkResponse(res: Response) {
  if (res.ok) return;
  const after = res.headers.get('retry-after');
  const exhausted = res.headers.get('x-ratelimit-remaining') === '0';
  const limited = res.status === 429 || (res.status === 403 && (after !== null || exhausted));
  if (!limited && ![408, 500, 502, 503, 504].includes(res.status))
    throw Error('GitHub request failed');
  const reset = exhausted ? Number(res.headers.get('x-ratelimit-reset')) * 1000 - Date.now() : 0;
  const delay =
    after === null
      ? 0
      : /^\d+$/.test(after)
        ? Number(after) * 1000
        : Date.parse(after) - Date.now();
  const minimum = Math.max(0, reset, delay);
  if (!Number.isFinite(minimum)) throw Error('Invalid provider backoff');
  throw new TransientGithubError(minimum || (limited ? 60000 : 0));
}
const numeric = z.number().int().positive().safe();
const api = 'https://api.github.com';
export async function executeGithub(
  target: Target,
  reconcile: boolean,
  beforePost: () => Promise<boolean>,
) {
  const cfg = configuration();
  if (!cfg?.key || !isResearchResource('github:' + target.repo))
    throw Error('Invalid installation');
  const { app, installation, key } = cfg;
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const data =
    encode({ alg: 'RS256', typ: 'JWT' }) +
    '.' +
    encode({ iss: app, iat: now - 60, exp: now + 300 });
  const jwt = data + '.' + sign('RSA-SHA256', Buffer.from(data), key).toString('base64url');
  const signal = AbortSignal.timeout(25000);
  async function request(path: string, credential: string, payload?: object): Promise<unknown> {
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
    checkResponse(res);
    return res.json();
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
    .object({ id: numeric, full_name: z.string(), description: z.string().nullable() })
    .parse(await request(base, token));
  if (repo.full_name.toLowerCase() !== target.repo.toLowerCase())
    throw Error('Repository mismatch');
  if (target.action === 'github:repo') return { id: repo.id, url, description: repo.description };
  const issuePath = base + '/issues/' + target.issue;
  const issue = z
    .object({ id: numeric, number: numeric, title: z.string(), pull_request: z.undefined() })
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
    const comments = z
      .array(z.unknown())
      .parse(await request(issuePath + '/comments?per_page=100', token));
    const matches = comments.flatMap((v) => {
      const m = comment.safeParse(v);
      return m.success ? [m.data.id] : [];
    });
    if (matches.length !== 1) throw Error('Outcome unresolved');
    id = matches[0]!;
  } else {
    signal.throwIfAborted();
    if (!(await beforePost())) return null;
    id = comment.parse(await request(issuePath + '/comments', token, { body })).id;
  }
  const check = comment.parse(await request(base + '/issues/comments/' + id, token));
  if (check.id !== id) throw Error('Comment mismatch');
  return { id, url: issueUrl + '#issuecomment-' + id };
}
