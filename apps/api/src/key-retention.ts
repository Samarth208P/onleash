import type { Database } from './database.js';
import { retentionOptions, type RetentionOptions } from './retention-options.js';

export async function keyRetention(
  sql: Database,
  owner: string,
  agent: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Agent');
  return sql.begin(async (tx) => {
    // Retain versions that may still be needed for work started before rotation.
    const rows = await tx<{ id: string }[]>`SELECT k.id FROM platform_agent_keys k
      JOIN platform_agents a ON a.id=k.agent_id
      WHERE a.owner=${owner} AND a.id=${agent} AND k.retired_at<=now()-interval '720 hours'
        AND NOT EXISTS (SELECT FROM platform_jobs j WHERE j.agent_id=a.id AND j.created_at<=k.retired_at
          AND (j.finished_at IS NULL OR j.finished_at>now()-interval '720 hours'))
        AND NOT EXISTS (SELECT FROM platform_actions p WHERE p.agent_id=a.id AND p.created_at<=k.retired_at
          AND (p.state NOT IN ('verified','failed','cancelled','expired','rejected') OR NOT EXISTS (
            SELECT FROM platform_action_transitions t WHERE t.action_id=p.id AND t.state=p.state
            HAVING max(t.created_at)<=now()-interval '720 hours')))
      ORDER BY k.retired_at,k.id LIMIT ${batch} ${apply ? tx`FOR UPDATE OF k SKIP LOCKED` : tx``}`;
    if (apply && rows.length)
      await tx`UPDATE platform_agent_keys SET agent_id=NULL,public_key=NULL,valid_from=NULL,retired_at=NULL
        WHERE agent_id=${agent} AND id IN ${tx(rows.map((row) => row.id))}`;
    return { applied: apply, keys: rows.length };
  });
}
