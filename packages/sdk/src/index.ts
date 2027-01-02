import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

const repo = z
  .string()
  .regex(/^[\w.-]{1,100}\/[\w.-]{1,100}$/)
  .refine((v) => v.split('/').every((p) => p !== '.' && p !== '..'));
const issue = z.number().int().positive().max(2147483647);
export const proposal = z.discriminatedUnion('action', [
  z.object({ action: z.literal('github:repo'), repo }).strict(),
  z.object({ action: z.literal('github:issue'), repo, issue }).strict(),
  z
    .object({
      action: z.literal('github:comment'),
      repo,
      issue,
      body: z
        .string()
        .max(10000)
        .refine((v) => !!v.trim() && !v.includes('\0')),
    })
    .strict(),
]);
export type Proposal = z.infer<typeof proposal>;
const uuid = z.string().uuid();
const credential = z.object({
  connection_id: uuid,
  access_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
const operation = z
  .object({
    action: z.string().regex(/^[a-z][a-z0-9_.-]{0,63}:[a-z][a-z0-9_.-]{0,63}$/),
    resource: z.string().min(1).max(512),
  })
  .strict();
const operationKey = z.string().regex(/^[A-Za-z0-9_.:-]{8,128}$/);
const decision = z.object({
  decision_id: uuid,
  allowed: z.boolean(),
  reason: z.string().min(1),
  replay: z.boolean(),
});
const outcome = z
  .object({
    id: uuid,
    connection_id: uuid,
    state: z.enum([
      'pending',
      'approved',
      'rejected',
      'cancelled',
      'running',
      'unknown',
      'manual_review',
      'verified',
      'expired',
      'failed',
    ]),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    expires_at: z.string().datetime(),
    receipt: z
      .object({
        id: z.number().int().positive(),
        url: z
          .string()
          .url()
          .refine((value) => {
            const url = new URL(value);
            return url.origin === 'https://github.com' && !url.username && !url.password;
          }),
        description: z.string().nullable().optional(),
        title: z.string().optional(),
      })
      .nullable(),
  })
  .refine((value) => (value.state === 'verified') === (value.receipt !== null));
export type Outcome = z.infer<typeof outcome>;

const commentReadback = z.object({
  id: z.number().int().positive(),
  body: z.string(),
  issue_url: z.string(),
  performed_via_github_app: z.object({ id: z.number().int().positive() }),
});

/** Compare historical evidence from independent trusted sources. Never grants access. */
export function matchesCommentReceipt(
  expected: Pick<Outcome, 'id' | 'connection_id' | 'digest'> & {
    proposal: Extract<Proposal, { action: 'github:comment' }>;
    appId: number;
  },
  status: unknown,
  readback: unknown,
): boolean {
  const input = proposal.safeParse(expected.proposal);
  const result = outcome.safeParse(status);
  const provider = commentReadback.safeParse(readback);
  if (
    !input.success ||
    input.data.action !== 'github:comment' ||
    !result.success ||
    !provider.success
  )
    return false;
  const { id, connection_id, digest, receipt, state } = result.data;
  const { repo, issue, body } = input.data;
  const comment = provider.data;
  const target = repo + '/issues/' + issue;
  return (
    state === 'verified' &&
    receipt !== null &&
    id === expected.id &&
    connection_id === expected.connection_id &&
    digest === expected.digest &&
    receipt.id === comment.id &&
    receipt.url === 'https://github.com/' + target + '#issuecomment-' + comment.id &&
    comment.issue_url.toLowerCase() === 'https://api.github.com/repos/' + target.toLowerCase() &&
    comment.performed_via_github_app.id === expected.appId &&
    comment.body === body + '\n\n<!-- onleash:' + id + ' -->'
  );
}

export class OnleashError extends Error {
  constructor(readonly status: number) {
    super('Onleash request failed (' + status + ')');
  }
}
export function origin(value: string) {
  const u = new URL(value);
  if (
    u.username ||
    u.password ||
    u.pathname !== '/' ||
    u.hash ||
    u.search ||
    !(
      u.protocol === 'https:' ||
      (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))
    )
  )
    throw new Error('Expected HTTPS origin or loopback HTTP');
  return u.origin;
}
export function integration(api: string, key?: string) {
  const base = origin(api) + '/v1/platform';

  async function request(
    path: string,
    body?: object,
    idempotency?: string,
    credential = key,
  ): Promise<unknown> {
    const res = await fetch(base + path, {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        ...(credential ? { authorization: 'Bearer ' + credential } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(idempotency ? { 'idempotency-key': idempotency } : {}),
      },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new OnleashError(res.status);
    return res.json();
  }
  return {
    async exchangeLocal(code: string) {
      return credential
        .extend({ expires_at: z.string().datetime() })
        .parse(await request('/mcp/exchange', { code }));
    },
    async pair(web: string, event_id: string, role: string, redirect_uri: string) {
      if (!key) throw Error('Organization key required');
      const domain = origin(web);
      const state = randomBytes(32).toString('base64url'),
        code_verifier = randomBytes(32).toString('base64url');
      const session = z.object({ id: uuid, expires_at: z.string().datetime() }).parse(
        await request('/connect-sessions', {
          event_id: uuid.parse(event_id),
          role,
          redirect_uri,
          state,
          code_challenge_method: 'S256',
          code_challenge: createHash('sha256').update(code_verifier).digest('base64url'),
        }),
      );
      return {
        url: domain + '/platform/connect?session=' + session.id,
        expires_at: session.expires_at,
        async finish(callback: string) {
          const url = new URL(callback);
          const code = url.searchParams.get('code');
          if (
            ['iss', 'state', 'code'].some((name) => url.searchParams.getAll(name).length !== 1) ||
            url.searchParams.has('error') ||
            url.username ||
            url.password ||
            url.searchParams.get('iss') !== origin(api) ||
            url.searchParams.get('state') !== state ||
            !code ||
            url.origin + url.pathname !== redirect_uri ||
            url.hash
          )
            throw Error('Invalid pairing callback');
          return credential
            .extend({ expires_at: z.string().datetime() })
            .parse(await request('/exchange', { code, code_verifier, redirect_uri }));
        },
      };
    },
    connect(input: z.infer<typeof credential>) {
      const token = credential.parse(input);
      const actions = key ? '/actions' : '/mcp/actions';
      const authorization = key ?? token.access_token;
      function scoped(raw: unknown) {
        const result = outcome.parse(raw);
        if (result.connection_id !== token.connection_id) throw new Error('Action unavailable');
        return result;
      }
      return {
        /** Only a fresh allow permits the receiving server to perform new work. */
        async authorize(input: z.infer<typeof operation>, idempotency: string) {
          if (!key) throw Error('Organization key required');
          const result = decision.parse(
            await request(
              '/authorize',
              { ...operation.parse(input), ...token },
              operationKey.parse(idempotency),
            ),
          );
          return {
            ...result,
            allowed: result.allowed && !result.replay && result.reason === 'allowed',
          };
        },
        async propose(input: Proposal, idempotency: string) {
          return scoped(
            await request(
              actions,
              { ...proposal.parse(input), ...token },
              operationKey.parse(idempotency),
              authorization,
            ),
          );
        },
        async status(id: string) {
          const result = scoped(
            await request(actions + '/' + uuid.parse(id), undefined, undefined, authorization),
          );
          if (result.id !== id) throw Error('Action unavailable');
          return result;
        },
        async revoke() {
          if (key) await request('/tokens/revoke', { access_token: token.access_token });
          else await request('/mcp/revoke', {}, undefined, authorization);
        },
      };
    },
  };
}
