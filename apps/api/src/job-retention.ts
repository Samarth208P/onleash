import type { Database } from './database.js';
import { closedGrant } from './retention-grant.js';
import { retentionOptions, type RetentionOptions } from './retention-options.js';

export async function jobRetention(
  sql: Database,
  owner: string,
  agent: string,
  workspace: string,
  options: RetentionOptions & { workspaceHold?: boolean } = {},
) {
  const { apply, batch } = retentionOptions(options, 'Agent');
  if (apply && options.workspaceHold !== false) throw Error('Workspace hold review required');
  return sql.begin(async (tx) => {
    // Never cascade into evidence or orphan a usage reservation.
    const rows = await tx<{ id: string }[]>`
      SELECT j.id FROM platform_jobs j
      JOIN platform_connections c ON c.id=j.connection_id
      JOIN platform_agents a ON a.id=j.agent_id
      WHERE a.owner=${owner} AND a.id=${agent} AND j.organization_id=${workspace}
        AND ${closedGrant(tx)}
        AND j.state IN ('succeeded','failed','cancelled')
        AND j.lease_token IS NULL AND j.lease_until IS NULL AND j.result IS NULL
        AND j.created_at<=now()-interval '720 hours'
        AND j.finished_at<=now()-interval '720 hours'
        AND NOT EXISTS (SELECT FROM platform_research_evidence WHERE job_id=j.id)
        AND NOT EXISTS (SELECT FROM platform_execution_usage WHERE organization_id=j.organization_id AND operation_id=j.id)
      ORDER BY j.finished_at,j.id LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF c,j SKIP LOCKED` : tx``}`;
    if (apply && rows.length)
      await tx`DELETE FROM platform_jobs WHERE id IN ${tx(rows.map((row) => row.id))}`;
    return { applied: apply, jobs: rows.length };
  });
}
