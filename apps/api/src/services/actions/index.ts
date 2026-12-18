import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { TransactionSql } from 'postgres';
import { z } from 'zod';
import { isResearchResource } from '@leash/shared';
import { sha256, rateLimit, jsonValue, type Database } from '../../database.js';
import { ApiError } from '../../errors.js';
import { configuration, executeGithub, TransientGithubError, type Target } from './github.js';

const uuid = z.string().uuid();
const common = {
  connection_id: uuid,
  access_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  repo: z.string().refine((v) => isResearchResource('github:' + v)),
};
const issue = z.number().int().positive().max(2147483647);
export const proposal = z.discriminatedUnion('action', [
  z.object({ ...common, action: z.literal('github:repo') }).strict(),
  z.object({ ...common, action: z.literal('github:issue'), issue }).strict(),
  z
    .object({
      ...common,
      action: z.literal('github:comment'),
      issue,
      body: z
        .string()
        .max(10000)
        .refine((v) => !!v.trim() && !v.includes('\0')),
    })
    .strict(),
]);
interface Action extends Target {
  organization_id: string;
  agent_id: string;
  connection_id: string;
  installation: string;
  token_hash: string;
  policy_version: number;
  expires_at: Date;
  digest: string;
  state: string;
}
function digest(a: Omit<Action, 'digest' | 'state'>) {
  return sha256(
    JSON.stringify([
      a.id,
      a.organization_id,
      a.agent_id,
      a.connection_id,
      a.installation,
      a.token_hash,
      a.policy_version,
      a.action,
      a.repo,
      a.issue,
      a.body,
      a.expires_at,
    ]),
  );
}
const missing = () => new ApiError(404, 'not_found', 'Action unavailable');
const denied = () =>
  new ApiError(
    403,
    'denied',
    'An active connection with the exact repository and permission is required',
  );
const conflict = () =>
  new ApiError(409, 'conflict', 'The proposal has changed, expired or already been decided');

async function grant(tx: TransactionSql, id: string, org: string, token: string) {
  const [g] = await tx<
    {
      agent_id: string;
      permissions: string[];
      resource: string;
      policy_version: number;
      available: boolean;
      expiry: Date;
    }[]
  >`SELECT c.agent_id,c.permissions,c.resource,c.policy_version,c.used_calls<c.max_calls AS available,
 least(t.expires_at,c.expires_at,e.expires_at) AS expiry
 FROM platform_connections c JOIN platform_agents a ON a.id=c.agent_id JOIN platform_events e ON e.id=c.event_id
 JOIN organizations o ON o.id=e.organization_id JOIN platform_tokens t ON t.connection_id=c.id
 WHERE c.id=${id} AND e.organization_id=${org} AND t.token_hash=${token}
 AND c.revoked_at IS NULL AND a.disabled_at IS NULL AND a.paused_at IS NULL AND e.closed_at IS NULL AND NOT o.disabled
 FOR UPDATE OF c FOR SHARE OF a,e,o,t`;
  return g;
}
function active(a: Action, g: Awaited<ReturnType<typeof grant>>, reserve = false) {
  const cfg = configuration();
  return (
    !!g &&
    cfg?.org === a.organization_id &&
    cfg.binding === a.installation &&
    g.agent_id === a.agent_id &&
    g.policy_version === a.policy_version &&
    g.resource === 'github:' + a.repo &&
    g.permissions.includes(a.action) &&
    g.expiry > new Date() &&
    (!reserve || g.available) &&
    digest(a) === a.digest
  );
}
type Auth = (header?: string) => Promise<string>;
export function registerActions(
  app: FastifyInstance,
  sql: Database,
  auth: { owner: Auth; integration: Auth; organization: Auth },
) {
  const base = '/v1/platform';
  const view = sql`SELECT p.id,p.connection_id,p.agent_id,CASE WHEN p.token_hash LIKE 'mcp:%' THEN 'paired_mcp' ELSE 'integration' END AS initiator,a.name AS agent_name,o.name AS organization_name,p.action,p.repo,p.issue,p.body,p.digest,p.policy_version,p.created_at,p.expires_at,
 CASE WHEN p.state IN ('pending','approved') AND p.expires_at<=now() THEN 'expired' ELSE p.state END AS state,r.receipt
 FROM platform_actions p JOIN platform_agents a ON a.id=p.agent_id JOIN organizations o ON o.id=p.organization_id LEFT JOIN platform_action_receipts r ON r.action_id=p.id`;
  const tokenHash = (header?: string) => {
    if (!header || !/^Bearer [A-Za-z0-9_-]{43}$/.test(header)) throw denied();
    return 'mcp:' + sha256(header.slice(7));
  };
  app.post<{ Params: { id: string } }>(base + '/owner/connections/:id/mcp-pair', async (req) => {
    const owner = await auth.owner(req.headers.authorization),
      id = uuid.parse(req.params.id);
    const cfg = configuration();
    if (!cfg) throw denied();
    const code = randomBytes(32).toString('base64url');
    const [row] = await sql`INSERT INTO platform_tokens(token_hash,connection_id,expires_at)
 SELECT ${'pair:' + sha256(code)},c.id,least(c.expires_at,e.expires_at,now()+interval '60 seconds')
 FROM platform_connections c JOIN platform_agents a ON a.id=c.agent_id JOIN platform_events e ON e.id=c.event_id JOIN organizations o ON o.id=e.organization_id
 WHERE c.id=${id} AND a.owner=${owner} AND e.organization_id=${cfg.org} AND NOT o.disabled AND c.revoked_at IS NULL AND a.disabled_at IS NULL AND a.paused_at IS NULL AND e.closed_at IS NULL AND least(c.expires_at,e.expires_at)>now() AND c.used_calls<c.max_calls
 RETURNING connection_id,expires_at`;
    if (!row) throw missing();
    return { ...row, code };
  });
  app.post(base + '/mcp/exchange', async (req) => {
    const { code } = z.object({ code: common.access_token }).strict().parse(req.body);
    const cfg = configuration();
    if (!cfg) throw denied();
    const access_token = randomBytes(32).toString('base64url');
    const [row] = await sql`WITH consumed AS (
 DELETE FROM platform_tokens WHERE token_hash=${'pair:' + sha256(code)} AND expires_at>now() RETURNING connection_id)
 INSERT INTO platform_tokens(token_hash,connection_id,expires_at)
 SELECT ${'mcp:' + sha256(access_token)},c.id,least(c.expires_at,e.expires_at,now()+interval '1 hour')
 FROM consumed JOIN platform_connections c ON c.id=consumed.connection_id JOIN platform_agents a ON a.id=c.agent_id JOIN platform_events e ON e.id=c.event_id JOIN organizations o ON o.id=e.organization_id
 WHERE e.organization_id=${cfg.org} AND NOT o.disabled AND c.revoked_at IS NULL AND a.disabled_at IS NULL AND a.paused_at IS NULL AND e.closed_at IS NULL AND least(c.expires_at,e.expires_at)>now() AND c.used_calls<c.max_calls
 RETURNING connection_id,expires_at`;
    if (!row) throw denied();
    return { ...row, access_token };
  });
  app.post(base + '/mcp/revoke', async (req) => {
    await sql`DELETE FROM platform_tokens WHERE token_hash=${tokenHash(req.headers.authorization)}`;
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>(base + '/mcp/actions/:id', async (req) => {
    const hash = tokenHash(req.headers.authorization),
      id = uuid.parse(req.params.id);
    const [row] =
      await sql`${view} JOIN platform_connections c ON c.id=p.connection_id JOIN platform_events e ON e.id=c.event_id JOIN platform_tokens t ON t.connection_id=c.id
 WHERE p.id=${id} AND t.token_hash=${hash} AND p.token_hash=t.token_hash AND least(t.expires_at,c.expires_at,e.expires_at)>now() AND c.revoked_at IS NULL AND a.disabled_at IS NULL AND a.paused_at IS NULL AND e.closed_at IS NULL AND NOT o.disabled`;
    if (!row) throw missing();
    return row;
  });
  for (const mcp of [true, false])
    app.post(base + (mcp ? '/mcp/actions' : '/actions'), async (req, reply) => {
      const org = mcp ? configuration()?.org : await auth.integration(req.headers.authorization);
      const cfg = configuration();
      if (!cfg) throw new ApiError(503, 'unavailable', 'GitHub actions are disabled');
      if (!org || cfg.org !== org) throw denied();
      const input = proposal.parse(req.body);
      if (mcp && tokenHash(req.headers.authorization) !== 'mcp:' + sha256(input.access_token))
        throw denied();
      const key = z
        .string()
        .regex(/^[A-Za-z0-9_.:-]{8,128}$/)
        .parse(req.headers['idempotency-key']);
      const token = (mcp ? 'mcp:' : '') + sha256(input.access_token);
      if (mcp) await rateLimit(sql, 'mcp:' + req.ip, 60);
      const row = await sql.begin(async (tx) => {
        const g = await grant(tx, input.connection_id, org, token);
        if (!g) throw denied();

        const [prior] = await tx<
          Action[]
        >`SELECT * FROM platform_actions WHERE connection_id=${input.connection_id} AND idempotency_key=${key}`;
        const data = {
          id: prior?.id ?? randomUUID(),
          organization_id: org,
          connection_id: input.connection_id,
          agent_id: g.agent_id,
          token_hash: token,
          installation: cfg.binding,
          policy_version: g.policy_version,
          action: input.action,
          repo: input.repo,
          issue: 'issue' in input ? input.issue : null,
          body: 'body' in input ? input.body : null,
          expires_at:
            prior?.expires_at ?? new Date(Math.min(Date.now() + 300000, g.expiry.getTime())),
        };
        const action = {
          ...data,
          digest: digest(data),
          state: data.action === 'github:comment' ? 'pending' : 'approved',
        };
        if (!active(action, g, !prior)) throw denied();
        if (prior && prior.digest !== action.digest) throw conflict();
        // grant() holds the connection lock, so concurrent proposals share one limit.
        if (!prior) {
          const [full] =
            await tx`SELECT 1 FROM platform_actions WHERE connection_id=${input.connection_id}
            AND state IN ('pending','approved','running','unknown') AND expires_at>now() OFFSET 19 LIMIT 1`;
          if (full)
            throw new ApiError(
              429,
              'rate_limited',
              'Too many outstanding actions for this connection',
            );
          await tx`INSERT INTO platform_actions ${tx({ ...action, idempotency_key: key })}`;
        }
        return (await tx`${view} WHERE p.id=${data.id}`)[0];
      });
      return reply.code(202).send(row);
    });
  for (const path of ['/actions', '/owner/actions'])
    app.get(base + path, async (req) => {
      const owner = await auth.owner(req.headers.authorization);
      const { status, cursor, history, ids } = z
        .object({
          status: z
            .enum([
              'pending',
              'approved',
              'running',
              'unknown',
              'manual_review',
              'rejected',
              'expired',
              'cancelled',
              'verified',
              'failed',
            ])
            .optional(),
          cursor: z
            .string()
            .regex(/^[01]_[a-f0-9-]{36}$/)
            .optional(),
          history: z.literal('all').optional(),
          ids: z
            .string()
            .max(36 * 20 + 19)
            .transform((value) => value.split(','))
            .pipe(z.array(uuid).min(1).max(20))
            .optional(),
        })
        .strict()
        .parse(req.query);
      const priority = history || status || ids ? sql`false` : sql`(state='pending')`;
      const anchor = cursor ? uuid.parse(cursor.slice(2)) : null;
      const rows =
        await sql`WITH inbox AS (${view} WHERE a.owner=${owner} ${ids ? sql`AND p.id IN ${sql(ids)}` : sql``})
        SELECT *, ${priority} AS priority FROM inbox WHERE true
        ${status ? sql`AND state=${status}` : sql``}
        ${anchor ? sql`AND (${priority},created_at,id)<(SELECT ${cursor?.startsWith('1_') ?? false}::boolean,created_at,id FROM inbox WHERE id=${anchor})` : sql``}
        ORDER BY priority DESC,created_at DESC,id DESC LIMIT 101`;
      const last = rows[99];
      const [counts] = ids
        ? []
        : await sql`SELECT count(*)::int pending FROM platform_actions p JOIN platform_agents a ON a.id=p.agent_id WHERE a.owner=${owner} AND p.state='pending' AND p.expires_at>now()`;
      return {
        items: rows.slice(0, 100).map((item) => {
          const row = { ...item };
          delete row.priority;
          return row;
        }),
        pending_count: counts?.pending,
        next_cursor: rows.length > 100 && last ? (last.priority ? '1_' : '0_') + last.id : null,
      };
    });
  for (const decision of ['approve', 'reject', null] as const) {
    app.post<{ Params: { id: string } }>(
      base + (decision ? '/owner/actions/:id/' + decision : '/actions/:id/decision'),
      async (req) => {
        const owner = await auth.owner(req.headers.authorization),
          id = uuid.parse(req.params.id);
        const input = z
          .object({
            digest: z.string().length(64),
            decision: decision ? z.literal(decision).optional() : z.enum(['approve', 'reject']),
          })
          .strict()
          .parse(req.body);
        return sql.begin(async (tx) => {
          const [p] = await tx<
            Action[]
          >`SELECT p.* FROM platform_actions p JOIN platform_agents a ON p.agent_id=a.id WHERE p.id=${id} AND a.owner=${owner} FOR UPDATE OF p FOR SHARE OF a`;
          if (!p) throw missing();
          if (p.state !== 'pending' || p.digest !== input.digest || digest(p) !== input.digest)
            throw conflict();
          const approve = (decision ?? input.decision) === 'approve';
          if (
            approve &&
            !active(p, await grant(tx, p.connection_id, p.organization_id, p.token_hash), true)
          )
            throw denied();
          const rows =
            await tx`UPDATE platform_actions SET state=${approve ? 'approved' : 'rejected'} WHERE id=${id} AND expires_at>clock_timestamp() RETURNING id`;
          if (!rows.length) throw conflict();
          return (await tx`${view} WHERE p.id=${id}`)[0];
        });
      },
    );
  }
  app.get<{ Params: { id: string } }>(base + '/actions/:id', async (req) => {
    const org = await auth.organization(req.headers.authorization),
      id = uuid.parse(req.params.id);
    const [row] = await sql`${view} WHERE p.id=${id} AND p.organization_id=${org}`;
    if (!row) throw missing();
    return row;
  });
  app.get<{ Params: { id: string } }>(base + '/receipts/:id', async (req) => {
    const owner = await auth.owner(req.headers.authorization),
      id = uuid.parse(req.params.id);
    const [r] =
      await sql`SELECT r.action_id AS id,r.receipt,r.created_at,p.digest,p.state,'GitHub' AS issuer FROM platform_action_receipts r JOIN platform_actions p ON p.id=r.action_id JOIN platform_agents a ON a.id=p.agent_id WHERE a.owner=${owner} AND p.id=${id}`;
    if (!r) throw missing();
    return r;
  });
}

export async function runAction(
  sql: Database,
  onDeferred?: (delayMs: number) => void,
): Promise<boolean> {
  const cfg = configuration();
  if (!cfg?.key) return false;
  const lease = randomUUID();
  const claim = await sql.begin(async (tx) => {
    const [p] = await tx<
      (Action & { lease_token: string | null })[]
    >`SELECT * FROM platform_actions WHERE organization_id=${cfg.org} AND
 (state IN ('approved','unknown') OR (state='pending' AND expires_at<=now()) OR (state='running' AND lease_until<=now()))
 ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`;
    if (!p) return null;
    // An expired worker lease alone never authorizes a second dispatch.
    const retry = p.state === 'running' && p.lease_token === null;
    const reconcile = !retry && (p.state === 'running' || p.state === 'unknown');
    let ordinal = 1;
    if (retry) {
      const [prior] =
        await tx`SELECT ordinal,retry_at FROM platform_action_attempts WHERE action_id=${p.id} AND kind='dispatch' ORDER BY ordinal DESC LIMIT 1`;
      if (!prior?.retry_at || prior.ordinal >= 3) {
        await tx`UPDATE platform_actions SET state='manual_review',lease_token=NULL,lease_until=NULL WHERE id=${p.id}`;
        return false;
      }
      ordinal = prior.ordinal + 1;
    }
    const g = await grant(tx, p.connection_id, p.organization_id, p.token_hash);
    if (!active(p, g, p.state === 'approved') || (!reconcile && p.expires_at <= new Date())) {
      await tx`UPDATE platform_actions SET lease_token=NULL,lease_until=NULL,state=${reconcile ? 'manual_review' : p.expires_at <= new Date() ? 'expired' : 'cancelled'} WHERE id=${p.id}`;
      return false;
    }
    const attempts =
      await tx`INSERT INTO platform_action_attempts(id,action_id,ordinal,kind) VALUES(${lease},${p.id},${ordinal},${reconcile ? 'reconcile' : 'dispatch'}) ON CONFLICT DO NOTHING RETURNING id`;
    if (!attempts.length) {
      await tx`UPDATE platform_actions SET state='manual_review',lease_token=NULL,lease_until=NULL WHERE id=${p.id}`;
      return false;
    }
    if (p.state === 'approved')
      await tx`UPDATE platform_connections SET used_calls=used_calls+1 WHERE id=${p.connection_id}`;
    await tx`UPDATE platform_actions SET state='running',lease_token=${lease},lease_until=now()+interval '60 seconds' WHERE id=${p.id}`;
    return { p, reconcile, ordinal };
  });
  if (!claim) return claim === false;
  const { p, reconcile, ordinal } = claim;
  let state = 'verified',
    receipt: Awaited<ReturnType<typeof executeGithub>> | undefined,
    posting = false;
  try {
    receipt = await executeGithub(p, reconcile, async () => {
      posting = await sql.begin(async (tx) => {
        const [locked] =
          await tx`SELECT id FROM platform_actions WHERE id=${p.id} AND lease_token=${lease} FOR UPDATE`;
        if (
          !locked ||
          !active(p, await grant(tx, p.connection_id, p.organization_id, p.token_hash))
        )
          return false;
        return (
          (
            await tx`SELECT id FROM platform_actions WHERE id=${p.id} AND least(expires_at,lease_until)>clock_timestamp()`
          ).length === 1
        );
      });
      return posting;
    });
    if (!receipt) state = 'cancelled';
  } catch (error) {
    if (!posting && !reconcile && ordinal < 3 && error instanceof TransientGithubError) {
      const delay =
        Math.max(error.minimumDelayMs, 2000 * 2 ** (ordinal - 1)) +
        Math.floor(Math.random() * 1000);
      if (delay < 300000) {
        const scheduled = await sql.begin(async (tx) => {
          const [row] =
            await tx`UPDATE platform_actions SET lease_token=NULL,lease_until=now()+${delay} * interval '1 millisecond'
          WHERE id=${p.id} AND lease_token=${lease} AND expires_at>now()+${delay} * interval '1 millisecond' RETURNING lease_until`;
          if (!row) return false;
          await tx`UPDATE platform_action_attempts SET retry_at=${row.lease_until} WHERE id=${lease}`;
          return true;
        });
        if (scheduled) {
          onDeferred?.(delay);
          return true;
        }
      }
    }
    // Rate-limited publication may have taken effect. Only a read-back can follow.
    if (posting && error instanceof TransientGithubError && error.minimumDelayMs > 0) {
      if (error.minimumDelayMs < 300000) {
        const rows =
          await sql`UPDATE platform_actions SET lease_until=now()+${error.minimumDelayMs} * interval '1 millisecond'
          WHERE id=${p.id} AND lease_token=${lease} AND expires_at>now()+${error.minimumDelayMs} * interval '1 millisecond' RETURNING id`;
        if (rows.length) {
          onDeferred?.(error.minimumDelayMs);
          return true;
        }
      }
      state = 'manual_review';
    } else state = reconcile ? 'manual_review' : posting ? 'unknown' : 'failed';
  }
  await sql.begin(async (tx) => {
    const rows =
      await tx`UPDATE platform_actions SET state=${state},lease_token=NULL,lease_until=NULL WHERE id=${p.id} AND lease_token=${lease} RETURNING id`;
    if (rows.length && receipt)
      await tx`INSERT INTO platform_action_receipts(action_id,receipt) VALUES(${p.id},${tx.json(jsonValue(receipt))})`;
  });
  return true;
}
