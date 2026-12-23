import type { Database } from './database.js';
import { retentionOptions, type RetentionOptions } from './retention-options.js';

export async function profileRetention(
  sql: Database,
  owner: string,
  agent: string,
  options: RetentionOptions = {},
) {
  const { apply } = retentionOptions(options, 'Agent');
  return sql.begin(async (tx) => {
    // Keep the disabled identity, key history and registration replay guard.
    const rows = await tx`SELECT a.id FROM platform_agents a
      WHERE a.id=${agent} AND a.owner=${owner}
        AND a.disabled_at<=now()-interval '336 hours'
        AND (a.name<>'Deleted agent' OR a.description<>'' OR a.endpoint<>'')
        AND NOT EXISTS (SELECT FROM platform_jobs j WHERE j.agent_id=a.id
          AND (j.state IN ('queued','running') OR j.finished_at IS NULL))
        AND NOT EXISTS (SELECT FROM platform_actions p WHERE p.agent_id=a.id
          AND (p.state IN ('pending','approved','running','unknown')
            OR (p.state='manual_review' AND NOT EXISTS (
              SELECT FROM platform_action_reviews r WHERE r.action_id=p.id AND r.outcome<>'inconclusive'))))
      ${apply ? tx`FOR UPDATE OF a SKIP LOCKED` : tx``}`;
    if (apply && rows.length)
      await tx`UPDATE platform_agents SET name='Deleted agent',description='',endpoint=''
        WHERE id=${agent} AND owner=${owner}`;
    return { applied: apply, profiles: rows.length };
  });
}
