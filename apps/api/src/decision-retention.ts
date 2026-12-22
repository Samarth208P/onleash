import type { Database } from './database.js';
import { retentionOptions, type RetentionOptions } from './retention-options.js';

// Only expire standalone authorization decisions. A job or a dispatched
// action has its own evidence and resolution window.
export async function decisionRetention(
  sql: Database,
  owner: string,
  agent: string,
  workspace: string,
  options: RetentionOptions & { workspaceHold?: boolean } = {},
) {
  const { apply, batch } = retentionOptions(options, 'Agent');
  if (apply && options.workspaceHold !== false) throw Error('Workspace hold review required');
  return sql.begin(async (tx) => {
    const rows = await tx<{ id: string }[]>`
      SELECT d.id FROM platform_decisions d
      JOIN platform_connections c ON c.id=d.connection_id
      JOIN platform_events e ON e.id=c.event_id
      JOIN platform_agents a ON a.id=c.agent_id
      WHERE a.owner=${owner} AND a.id=${agent} AND e.organization_id=${workspace}
        AND least(c.revoked_at,c.expires_at)<=now()-interval '720 hours'
        AND d.created_at<=now()-interval '720 hours'
        AND NOT EXISTS (SELECT FROM platform_tokens t WHERE t.connection_id=c.id AND t.expires_at>now())
        AND NOT EXISTS (SELECT FROM platform_codes k WHERE k.connection_id=c.id AND k.consumed_at IS NULL AND k.expires_at>now())
        AND NOT EXISTS (SELECT FROM platform_jobs j WHERE j.decision_id=d.id)
        AND NOT EXISTS (SELECT FROM platform_actions p WHERE p.id=d.id)
      ORDER BY d.created_at,d.id LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF c,d SKIP LOCKED` : tx``}`;
    if (apply && rows.length) {
      await tx`DELETE FROM platform_decisions WHERE id IN ${tx(rows.map((row) => row.id))}`;
    }
    return { applied: apply, decisions: rows.length };
  });
}
