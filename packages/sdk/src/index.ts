import { createHash, randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/** Server-only integration. The application must check tenant and resource access in read(). */
export function websiteHandler(config: {
  api: string;
  site: string;
  key: string;
  website: string;
  resources: string[];
  consumeNonce: (nonce: string, expires: number) => Promise<boolean>;
  read: (scope: {
    resource: string;
    connection: string;
    task: string | null;
    operation: string;
  }) => Promise<{ source: string; content: string } | null>;
}) {
  const key = z
    .string()
    .regex(/^[\w-]{43}$/)
    .parse(config.key);
  const sign = (body: string) => createHmac('sha256', key).update(body).digest('hex');
  const site = uuid.parse(config.site);
  const website = origin(config.website);
  async function native(
    action: 'lookup' | 'applied',
    proposal: string,
    revision: number,
    nativeId?: string,
  ) {
    const body = JSON.stringify({
      site,
      proposal: uuid.parse(proposal),
      revision,
      action,
      time: Date.now(),
      nativeId,
    });
    const response = await fetch(origin(config.api) + '/v1/sites/native', {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', 'onleash-signature': sign(body) },
      body,
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw Error('Native review request denied');
    return response.json();
  }
  return {
    async receive(body: string, signature: string) {
      if (
        !/^[a-f0-9]{64}$/.test(signature) ||
        !timingSafeEqual(Buffer.from(sign(body)), Buffer.from(signature))
      )
        throw Error('Invalid signature');
      const msg = z
        .object({
          site: z.literal(site),
          origin: z.literal(website),
          time: z.number(),
          nonce: uuid,
        })
        .parse(JSON.parse(body));
      if (
        Math.abs(msg.time - Date.now()) > 60000 ||
        !(await config.consumeNonce(msg.nonce, msg.time + 61000))
      )
        throw Error('Expired or replayed request');
      const payload = JSON.parse(body);
      if (payload.action === 'verify')
        return { proof: sign(uuid.parse(payload.challenge)), resources: config.resources };
      const scope = z
        .object({
          action: z.literal('read'),
          connection: uuid,
          task: uuid.nullable(),
          operation: uuid,
          resource: z.string(),
        })
        .parse(payload);
      if (!config.resources.includes(scope.resource)) throw Error('Resource outside scope');
      const result = await config.read(scope);
      if (!result) throw Error('Resource access denied');
      return { source: result.source, content: result.content };
    },
    async lookup(proposal: string, revision: number) {
      return z
        .object({
          source: z.string(),
          resource: z.string(),
          connection: uuid,
          task: uuid.nullable(),
          suggestion: z.string(),
          status: z.enum(['accepted', 'applied']),
        })
        .parse(await native('lookup', proposal, revision));
    },
    async confirmApplied(proposal: string, revision: number, nativeId: string) {
      return z
        .object({ ok: z.literal(true) })
        .parse(await native('applied', proposal, revision, nativeId));
    },
  };
}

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
