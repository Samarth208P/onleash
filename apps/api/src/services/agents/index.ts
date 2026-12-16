import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sha256, type Database } from '../../database.js';
import { ApiError } from '../../errors.js';

const params = z.object({ id: z.string().uuid() });
const interval = z.union([
  z.object({ days: z.enum(['7', '30']).default('30') }).strict(),
  z
    .object({ from: z.string().datetime(), to: z.string().datetime() })
    .strict()
    .refine((v) => Date.parse(v.to) > Date.parse(v.from)),
]);
const missing = () => new ApiError(404, 'not_found', 'Agent unavailable');
export function registerAgents(
  app: FastifyInstance,
  sql: Database,
  owner: (header?: string) => Promise<string>,
) {
  const base = '/v1/platform/agents/:id';
  async function owned(input: unknown, header?: string) {
    const who = await owner(header);
    const { id } = params.parse(input);
    const [agent] =
      await sql`SELECT id,name,description,endpoint,public_key,managed,created_at,disabled_at,paused_at FROM platform_agents WHERE id=${id} AND owner=${who}`;
    if (!agent) throw missing();
    return { agent, id, who };
  }
  app.get(base, async (req) => {
    const { agent, id } = await owned(req.params, req.headers.authorization);
    const keys =
      await sql`SELECT id,public_key,valid_from,retired_at FROM platform_agent_keys WHERE agent_id=${id} ORDER BY valid_from DESC`;
    return { ...agent, fingerprint: sha256(agent.public_key), keys };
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
  app.get(base + '/activity', async (req) => {
    const { id } = await owned(req.params, req.headers.authorization);
    const { cursor } = z.object({ cursor: z.string().uuid().optional() }).parse(req.query);
    const rows =
      await sql`SELECT d.id,d.connection_id,d.action,d.resource,d.allowed,d.reason,d.created_at FROM platform_decisions d JOIN platform_connections c ON c.id=d.connection_id WHERE c.agent_id=${id}
 ${cursor ? sql`AND (d.created_at,d.id)<(SELECT p.created_at,p.id FROM platform_decisions p JOIN platform_connections pc ON pc.id=p.connection_id WHERE p.id=${cursor} AND pc.agent_id=${id})` : sql``}
 ORDER BY d.created_at DESC,d.id DESC LIMIT 51`;
    return { items: rows.slice(0, 50), next_cursor: rows.length > 50 ? rows[49]!.id : null };
  });
  app.get(base + '/metrics', async (req) => {
    const { id, agent } = await owned(req.params, req.headers.authorization);
    const q = interval.parse(req.query);
    const to = 'to' in q ? new Date(q.to) : new Date();
    const from = 'from' in q ? new Date(q.from) : new Date(+to - Number(q.days) * 86400000);
    const [metrics] = await sql`WITH outcomes AS (
 SELECT state,finished_at,started_at FROM platform_jobs WHERE agent_id=${id}
 UNION ALL SELECT a.state,max(t.created_at) FILTER(WHERE t.state IN ('verified','failed','cancelled')),min(t.created_at) FILTER(WHERE t.state='running')
 FROM platform_actions a JOIN platform_action_transitions t ON t.action_id=a.id WHERE a.agent_id=${id} GROUP BY a.id
 ), totals AS (
 SELECT count(*) FILTER(WHERE state IN ('succeeded','verified'))::int succeeded,
 count(*) FILTER(WHERE state='failed')::int failed,count(*) FILTER(WHERE state='cancelled')::int cancelled,
 percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM finished_at-started_at)*1000) FILTER(WHERE state<>'cancelled') p50_ms,
 percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM finished_at-started_at)*1000) FILTER(WHERE state<>'cancelled') p95_ms
 FROM outcomes WHERE finished_at>=${from} AND finished_at<${to}
 ), decisions AS (
 SELECT count(*) FILTER(WHERE d.allowed)::int allowed,count(*) FILTER(WHERE NOT d.allowed)::int denied
 FROM platform_decisions d JOIN platform_connections c ON c.id=d.connection_id WHERE c.agent_id=${id} AND d.created_at>=${from} AND d.created_at<${to}
 )
 SELECT totals.*,decisions.*,
 (SELECT count(*)::int FROM platform_jobs j WHERE j.agent_id=${id} AND j.state='succeeded' AND j.result->>'method'='repo_summary_readback' AND j.finished_at>=${from} AND j.finished_at<${to}) verified_research,
 (SELECT count(*)::int FROM platform_action_receipts r JOIN platform_actions a ON a.id=r.action_id WHERE a.agent_id=${id} AND r.created_at>=${from} AND r.created_at<${to}) verified_github,
 (SELECT count(*)::int FROM platform_actions a WHERE a.agent_id=${id} AND a.state IN ('manual_review','unknown')) unresolved,succeeded::float8/nullif(succeeded+failed,0) success_rate,
 (SELECT count(*)::int FROM platform_connections c JOIN platform_events e ON c.event_id=e.id JOIN organizations o ON o.id=e.organization_id
 WHERE c.agent_id=${id} AND c.revoked_at IS NULL AND c.expires_at>now() AND e.closed_at IS NULL AND NOT o.disabled AND c.used_calls<c.max_calls AND ${!agent.paused_at && !agent.disabled_at}) active_connections FROM totals,decisions`;
    return { ...metrics, from, to, cost_usd: null };
  });
}
