import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from './database.js';
import { ApiError } from './errors.js';
import { pageOf, pageOrder } from './paging.js';

const path = '/v1/platform/owner/action-reviews';
const summary = z.object({ summary: z.literal('true') }).strict();
const query = z
  .object({ cursor: z.string().uuid().optional(), closed: z.literal('true').optional() })
  .strict();
export const reviewDecision = z
  .object({
    outcome: z.enum(['confirmed', 'not_found', 'inconclusive']),
    evidence: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .refine((value) => !value.includes('\0')),
  })
  .strict();

export function registerActionReviews(
  app: FastifyInstance,
  sql: Database,
  authenticate: (header?: string, bucket?: 'owner' | 'notifications') => Promise<string>,
) {
  app.get(path, async (request, reply) => {
    const countsOnly = summary.safeParse(request.query).success;
    const owner = await authenticate(
      request.headers.authorization,
      countsOnly ? 'notifications' : 'owner',
    );
    reply.header('Cache-Control', 'no-store');
    if (countsOnly) {
      const [counts] = await sql`SELECT
        count(*) FILTER(WHERE p.state='pending' AND p.expires_at>now())::int pending,
        count(*) FILTER(WHERE p.state IN ('manual_review','unknown') AND NOT EXISTS (
          SELECT 1 FROM platform_action_reviews r WHERE r.action_id=p.id AND r.outcome<>'inconclusive'
        ))::int unresolved
        FROM platform_actions p JOIN platform_agents a ON a.id=p.agent_id
        WHERE a.owner=${owner} AND p.state IN ('pending','manual_review','unknown')`;
      return counts;
    }
    const { closed, cursor } = query.parse(request.query);
    const size = 20;
    const rows = await sql`
    WITH visible AS (
      SELECT p.id,p.created_at FROM platform_actions p JOIN platform_agents a ON a.id=p.agent_id
      WHERE a.owner=${owner} AND p.state IN ('unknown','manual_review')
      AND EXISTS (SELECT 1 FROM platform_action_reviews r WHERE r.action_id=p.id AND r.outcome<>'inconclusive')=${!!closed}
    ), page AS (${pageOrder(sql, { cursor }, size)})
    SELECT p.id,p.created_at,a.name AS agent_name,o.name AS organization_name,p.state,p.action,p.repo,p.issue,p.body,
      CASE WHEN p.action='github:comment' THEN '<!-- onleash:'||p.id||' -->' END AS marker,
      COALESCE((SELECT json_agg(json_build_object('kind',t.kind,'ordinal',t.ordinal,'created_at',t.created_at)
        ORDER BY t.created_at,t.kind,t.ordinal) FROM platform_action_attempts t WHERE t.action_id=p.id),'[]') AS attempts,
      COALESCE((SELECT json_agg(json_build_object('reviewer',r.reviewer,'outcome',r.outcome,'evidence',r.evidence,'created_at',r.created_at)
        ORDER BY r.created_at,r.id) FROM platform_action_reviews r WHERE r.action_id=p.id),'[]') AS reviews
    FROM page JOIN platform_actions p ON p.id=page.id JOIN platform_agents a ON a.id=p.agent_id
      JOIN organizations o ON o.id=p.organization_id ORDER BY p.created_at DESC,p.id DESC`;
    return pageOf(rows, size);
  });
  app.post<{ Params: { id: string } }>(path + '/:id', async (request) => {
    const owner = await authenticate(request.headers.authorization);
    const id = z.string().uuid().parse(request.params.id);
    const { outcome, evidence } = reviewDecision.parse(request.body);
    return sql.begin(async (tx) => {
      // Serialize all decisions and check the latest history after acquiring the action lock.
      const [action] =
        await tx`SELECT p.state FROM platform_actions p JOIN platform_agents a ON a.id=p.agent_id
        WHERE p.id=${id} AND a.owner=${owner} FOR UPDATE OF p`;
      if (!action) throw new ApiError(404, 'not_found', 'Action unavailable.');
      if (action.state !== 'manual_review')
        throw new ApiError(409, 'conflict', 'This action is not ready for manual review.');
      const [record] =
        await tx`INSERT INTO platform_action_reviews(action_id,reviewer,outcome,evidence)
        SELECT ${id},${owner},${outcome},${evidence}
        WHERE NOT EXISTS (SELECT 1 FROM platform_action_reviews WHERE action_id=${id} AND outcome<>'inconclusive')
        RETURNING id,created_at,outcome`;
      if (!record)
        throw new ApiError(409, 'conflict', 'This review has already closed. Refresh the list.');
      return record;
    });
  });
}
