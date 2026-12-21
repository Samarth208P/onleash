import { decisionInterval, decisionFileSize, decisionPage, metricsInterval } from '@leash/shared';
import { pageOrder, pageOf } from '../../paging.js';
import { randomUUID } from 'node:crypto';
import { bearer, freshAccount } from '../../accounts.js';
import { bounded } from '../../adapters.js';
import type { PlatformRuntime } from '../platform-runtime.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sha256, type Database } from '../../database.js';
import { ApiError } from '../../errors.js';

const params = z.object({ id: z.string().uuid() });
const missing = () => new ApiError(404, 'not_found', 'Agent unavailable');
// Both registration paths verify key control. A paired assistant instead holds a
// connection credential, which says nothing about who holds the signing key.
export function agentAssurance(sql: Database) {
  return sql`CASE WHEN a.managed THEN 'managed_runtime' ELSE 'external_key_proof' END AS key_control,
    EXISTS (SELECT 1 FROM platform_connections c JOIN platform_events e ON e.id=c.event_id
      JOIN organizations o ON o.id=e.organization_id JOIN platform_tokens t ON t.connection_id=c.id
      WHERE c.agent_id=a.id AND t.token_hash LIKE 'mcp:%' AND NOT o.disabled
      AND a.disabled_at IS NULL AND a.paused_at IS NULL AND c.revoked_at IS NULL AND e.closed_at IS NULL
      AND least(c.expires_at,e.expires_at,t.expires_at)>now()) AS paired_assistant`;
}
export function registerAgents(
  app: FastifyInstance,
  sql: Database,
  owner: (header?: string, bucket?: 'owner' | 'export') => Promise<string>,
  runtime?: PlatformRuntime,
) {
  const base = '/v1/platform/agents/:id';
  async function owned(input: unknown, header?: string, bucket: 'owner' | 'export' = 'owner') {
    const who = await owner(header, bucket);
    const { id } = params.parse(input);
    const [agent] =
      await sql`SELECT id,name,description,endpoint,public_key,managed,created_at,disabled_at,paused_at,
        ${agentAssurance(sql)} FROM platform_agents a WHERE id=${id} AND owner=${who}`;
    if (!agent) throw missing();
    return { agent, id, who };
  }
  app.get(base, async (req) => {
    const { agent, id } = await owned(req.params, req.headers.authorization);
    const keys =
      await sql`WITH visible AS NOT MATERIALIZED (SELECT id,public_key,valid_from AS created_at,retired_at FROM platform_agent_keys WHERE agent_id=${id}) ${pageOrder(sql, req.query, 50)}`;
    const page = pageOf(keys, 50);
    return {
      ...agent,
      fingerprint: sha256(agent.public_key),
      next_cursor: page.next_cursor,
      keys: page.items.map(({ created_at, ...key }) => ({ ...key, valid_from: created_at })),
    };
  });
  app.get(base + '/audit', async (req) => {
    const { id } = await owned(req.params, req.headers.authorization);
    const { before } = z
      .object({
        before: z
          .string()
          .regex(/^[1-9][0-9]{0,18}$/)
          .optional(),
      })
      .strict()
      .parse(req.query);
    const rows =
      await sql`SELECT id::text AS cursor,event,connection_id,occurred_at FROM platform_agent_audit WHERE agent_id=${id}
       ${before ? sql`AND id < ${before}::numeric` : sql``} ORDER BY id DESC LIMIT 51`;
    return { items: rows.slice(0, 50), next_cursor: rows.length > 50 ? rows[49]!.cursor : null };
  });
  app.post(base + '/keys/managed', async (req) => {
    const { agent, id, who } = await owned(req.params, req.headers.authorization);
    if (!agent.managed || agent.disabled_at) throw missing();
    const { fingerprint } = z
      .object({ fingerprint: z.string().regex(/^[0-9a-f]{64}$/) })
      .strict()
      .parse(req.body);
    if (!runtime) throw new ApiError(503, 'unavailable', 'Managed runtime unavailable');
    const hash = sha256(bearer(req.headers.authorization));
    const changed = () =>
      new ApiError(409, 'conflict', 'Reload the agent before rotating the key.');
    const current = await sql.begin(async (tx) => {
      await freshAccount(tx, hash);
      const [row] =
        await tx`SELECT public_key,coalesce(runtime_id,id) AS slot FROM platform_agents WHERE id=${id} AND owner=${who} AND managed AND disabled_at IS NULL`;
      if (!row || sha256(row.public_key) !== fingerprint) throw changed();
      return row;
    });
    const slot = randomUUID();
    // Prove both derivation slots outside the database transaction.
    const replacement = await bounded(async (signal) => {
      const previous = await runtime.provision(current.slot, signal);
      if (previous.public_key !== current.public_key) throw Error('Key mismatch');
      return runtime.provision(slot, signal);
    }, 20000).catch(() => {
      throw new ApiError(503, 'unavailable', 'Managed key control could not be verified');
    });
    if (replacement.public_key === current.public_key) throw changed();
    return sql.begin(async (tx) => {
      await freshAccount(tx, hash);
      const [updated] =
        await tx`UPDATE platform_agents SET runtime_id=${slot},public_key=${replacement.public_key},endpoint=${replacement.endpoint}
        WHERE id=${id} AND owner=${who} AND public_key=${current.public_key} AND managed AND disabled_at IS NULL RETURNING id`;
      if (!updated) throw changed();
      await tx`UPDATE platform_connections SET revoked_at=now() WHERE agent_id=${id} AND revoked_at IS NULL`;
      await tx`UPDATE platform_actions SET state='cancelled' WHERE agent_id=${id} AND state IN ('pending','approved')`;
      return { id, fingerprint: sha256(replacement.public_key) };
    });
  });
  for (const op of ['pause', 'resume']) {
    app.post(base + '/' + op, async (req) => {
      const { id, who } = await owned(req.params, req.headers.authorization);
      const rows =
        await sql`UPDATE platform_agents SET paused_at=CASE WHEN ${op}='pause' THEN coalesce(paused_at,now()) ELSE NULL END WHERE id=${id} AND owner=${who} AND disabled_at IS NULL RETURNING id`;
      if (!rows.length) throw missing();
      return { ok: true };
    });
  }
  // Return file boundaries and counts only. Even tied timestamps split on the database ID.
  app.get(base + '/export-parts', async (req) => {
    const { id } = await owned(req.params, req.headers.authorization, 'export');
    const window = decisionInterval.parse(req.query);
    const parts = await sql`WITH ranked AS (
      SELECT d.id,d.allowed,row_number() OVER (ORDER BY d.created_at DESC,d.id DESC)-1 AS n
      FROM platform_decisions d JOIN platform_connections c ON c.id=d.connection_id
      WHERE c.agent_id=${id} AND d.created_at>=${new Date(window.from)} AND d.created_at<${new Date(window.to)}
    ) SELECT (array_agg(id ORDER BY n DESC))[1] AS last_id,
      count(*) FILTER(WHERE allowed)::int AS allowed,
      count(*) FILTER(WHERE NOT allowed)::int AS denied
      FROM ranked GROUP BY n / ${decisionFileSize}::bigint ORDER BY min(n)`;
    return { parts };
  });
  for (const exporting of [false, true]) {
    app.get(base + (exporting ? '/export' : '/activity'), async (req) => {
      const { id } = await owned(
        req.params,
        req.headers.authorization,
        exporting ? 'export' : 'owner',
      );
      const paging = z.object({ cursor: z.string().uuid().optional() }).strict();
      const simple = paging.safeParse(req.query);
      const selected = exporting || !simple.success ? decisionPage.parse(req.query) : undefined;
      const cursor = selected?.cursor ?? simple.data?.cursor;
      const limit = exporting ? 500 : 50;
      const range = selected
        ? sql`AND d.created_at>=${new Date(selected.from)} AND d.created_at<${new Date(selected.to)}`
        : sql``;
      if (cursor) {
        const [anchor] =
          await sql`SELECT d.id FROM platform_decisions d JOIN platform_connections c ON c.id=d.connection_id
          WHERE c.agent_id=${id} AND d.id=${cursor} ${range}`;
        if (!anchor) throw new ApiError(400, 'invalid_request', 'Invalid activity cursor');
      }
      const rows =
        await sql`SELECT d.id,d.action,d.allowed,d.created_at ${exporting ? sql`` : sql`,d.connection_id,d.resource,d.reason`}
        FROM platform_decisions d JOIN platform_connections c ON c.id=d.connection_id
        WHERE c.agent_id=${id} ${range}
        ${cursor ? sql`AND (d.created_at,d.id)<(SELECT created_at,id FROM platform_decisions WHERE id=${cursor})` : sql``}
        ORDER BY d.created_at DESC,d.id DESC LIMIT ${limit + 1}`;
      return {
        items: rows.slice(0, limit),
        next_cursor: rows.length > limit ? rows[limit - 1]!.id : null,
      };
    });
  }
  app.get(base + '/metrics', async (req) => {
    const { id, agent } = await owned(req.params, req.headers.authorization);
    const q = metricsInterval.parse(req.query);
    // Use the database clock and round up to a serializable exclusive millisecond.
    const to =
      'to' in q
        ? new Date(q.to)
        : (
            await sql<
              { cutoff: Date }[]
            >`SELECT date_trunc('milliseconds',clock_timestamp()) + interval '1 millisecond' AS cutoff`
          )[0]!.cutoff;
    const from = 'from' in q ? new Date(q.from) : new Date(+to - Number(q.days) * 86400000);
    const [metrics] = await sql`WITH action_times AS (
 SELECT a.id,a.state,a.action,a.created_at,
   min(t.created_at) FILTER(WHERE t.state='approved') approved_at,
   min(t.created_at) FILTER(WHERE t.state='running') started_at,
   max(t.created_at) FILTER(WHERE t.state IN ('verified','failed','cancelled')) finished_at
 FROM platform_actions a JOIN platform_action_transitions t ON t.action_id=a.id
 WHERE a.agent_id=${id} GROUP BY a.id
 ), approvals AS (
 SELECT count(*)::int approval_count,
   percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM approved_at-created_at)*1000) approval_p50_ms,
   percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM approved_at-created_at)*1000) approval_p95_ms
 FROM action_times WHERE action='github:comment' AND approved_at>=created_at
   AND approved_at>=${from} AND approved_at<${to}
 ), research AS (
 SELECT j.state,j.started_at,j.finished_at,
   EXISTS (SELECT FROM platform_decisions d WHERE d.id=j.decision_id AND d.connection_id=j.connection_id
     AND d.action='research:run' AND d.resource='github:'||j.repo AND d.allowed) AS policy_matched,
   coalesce(e.verified,f.verified) AS verified,coalesce(e.category,f.category) AS category,
   CASE WHEN e.job_id IS NULL THEN f.runtime ELSE e.runtime END AS runtime
 FROM platform_jobs j LEFT JOIN platform_research_evidence e ON e.job_id=j.id
 CROSS JOIN LATERAL research_facts(j.state,j.result,j.error) f
 WHERE j.agent_id=${id} AND j.finished_at>=${from} AND j.finished_at<${to}
 ), outcomes AS (
 SELECT state,finished_at,started_at,category,policy_matched,verified AS proof_present FROM research
 UNION ALL SELECT state,finished_at,started_at,'github',
   coalesce(approved_at>=created_at AND approved_at<=started_at AND started_at<=finished_at,false),
   EXISTS (SELECT FROM platform_action_receipts r WHERE r.action_id=action_times.id
     AND jsonb_typeof(r.receipt->'id')='number' AND r.receipt->>'id' ~ '^[1-9][0-9]*$')
 FROM action_times
 ), samples AS (
 SELECT state,category,policy_matched,proof_present,CASE WHEN state IN ('verified','succeeded','failed') AND started_at<=finished_at
   THEN extract(epoch FROM finished_at-started_at)*1000 END AS elapsed
 FROM outcomes WHERE finished_at>=${from} AND finished_at<${to}
 ), totals AS (
 SELECT count(elapsed)::int timed_count,
 -- Match evidence to the same successful operations, even when decisions and receipts span windows.
 json_build_object(
   'policy_matched', count(*) FILTER(WHERE state IN ('succeeded','verified') AND policy_matched),
   'policy_unknown', count(*) FILTER(WHERE state IN ('succeeded','verified') AND NOT policy_matched),
   'proof_present', count(*) FILTER(WHERE state IN ('succeeded','verified') AND proof_present),
   'proof_unknown', count(*) FILTER(WHERE state IN ('succeeded','verified') AND NOT proof_present)
 ) AS success_evidence,
 count(*) FILTER(WHERE state IN ('succeeded','verified'))::int succeeded,
 count(*) FILTER(WHERE state='failed')::int failed,count(*) FILTER(WHERE state='cancelled')::int cancelled,
 json_build_object(
   'github', count(*) FILTER(WHERE state='failed' AND category='github'),
   'mismatch', count(*) FILTER(WHERE state='failed' AND category='mismatch'),
   'unavailable', count(*) FILTER(WHERE state='failed' AND category='unavailable'),
   'research', count(*) FILTER(WHERE state='failed' AND category='research')
 ) AS failure_counts,
 percentile_cont(0.5) WITHIN GROUP (ORDER BY elapsed) p50_ms,
 percentile_cont(0.95) WITHIN GROUP (ORDER BY elapsed) p95_ms
 FROM samples
 ), decisions AS (
 SELECT count(*) FILTER(WHERE d.allowed)::int allowed,count(*) FILTER(WHERE NOT d.allowed)::int denied
 FROM platform_decisions d JOIN platform_connections c ON c.id=d.connection_id WHERE c.agent_id=${id} AND d.created_at>=${from} AND d.created_at<${to}
 )
 SELECT totals.*,decisions.*,approvals.*,
 (SELECT coalesce(json_agg(scores ORDER BY task,evaluator,runtime),'[]'::json) FROM (
  SELECT 'repo-summary-v1' AS task,'readback-v1' AS evaluator,runtime,
    count(*) FILTER(WHERE state='succeeded')::int AS passed,
    count(*) FILTER(WHERE state='failed')::int AS failed
  FROM research WHERE runtime IS NOT NULL GROUP BY runtime
 ) scores) AS evaluations,
 (SELECT count(*)::int FROM platform_jobs WHERE agent_id=${id} AND state IN ('failed','succeeded','cancelled') AND finished_at IS NULL) AS undated_jobs,
 (SELECT count(*)::int FROM research WHERE verified) verified_research,
 (SELECT count(*)::int FROM platform_action_receipts r JOIN platform_actions a ON a.id=r.action_id WHERE a.agent_id=${id} AND r.created_at>=${from} AND r.created_at<${to}) verified_github,
 (SELECT count(*)::int FROM platform_actions a WHERE a.agent_id=${id} AND a.state IN ('manual_review','unknown')
   AND NOT EXISTS (SELECT 1 FROM platform_action_reviews r WHERE r.action_id=a.id AND r.outcome<>'inconclusive')) unresolved,succeeded::float8/nullif(succeeded+failed,0) success_rate,
 (SELECT count(*)::int FROM platform_connections c JOIN platform_events e ON c.event_id=e.id JOIN organizations o ON o.id=e.organization_id
 WHERE c.agent_id=${id} AND c.revoked_at IS NULL AND c.expires_at>now() AND e.closed_at IS NULL AND NOT o.disabled AND c.used_calls<c.max_calls AND ${!agent.paused_at && !agent.disabled_at}) active_connections FROM totals,decisions,approvals`;
    return { ...metrics, from, to, cost_usd: null };
  });
}
