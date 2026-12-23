import type { Database } from './database.js';
import { retentionOptions, type RetentionOptions } from './retention-options.js';

export async function actionRetention(
  sql: Database,
  owner: string,
  agent: string,
  workspace: string,
  options: RetentionOptions & { workspaceHold?: boolean } = {},
) {
  const { apply, batch } = retentionOptions(options, 'Agent');
  if (apply && options.workspaceHold !== false) throw Error('Workspace hold review required');
  return sql.begin(async (tx) => {
    // The proposal is also the idempotency record. Keep it while its grant
    // could accept a replay or a dependent charge still needs proof of resolution.
    const rows = await tx<{ id: string }[]>`
      SELECT p.id FROM platform_actions p
      JOIN platform_connections c ON c.id=p.connection_id
      JOIN platform_agents a ON a.id=p.agent_id
      WHERE p.organization_id=${workspace} AND a.owner=${owner} AND a.id=${agent}
        AND least(c.revoked_at,c.expires_at)<=now()-interval '720 hours'
        AND p.created_at<=now()-interval '720 hours'
        AND p.state IN ('verified','failed','cancelled','expired','rejected')
        AND p.lease_token IS NULL AND p.lease_until IS NULL
        AND NOT EXISTS (SELECT FROM platform_tokens WHERE connection_id=c.id AND expires_at>now())
        AND NOT EXISTS (SELECT FROM platform_codes WHERE connection_id=c.id AND consumed_at IS NULL AND expires_at>now())
        AND EXISTS (SELECT FROM platform_action_transitions WHERE action_id=p.id AND state=p.state)
        AND NOT EXISTS (SELECT FROM platform_action_transitions WHERE action_id=p.id AND created_at>now()-interval '720 hours')
        AND NOT EXISTS (SELECT FROM platform_action_attempts WHERE action_id=p.id AND created_at>now()-interval '720 hours')
        AND NOT EXISTS (SELECT FROM platform_action_receipts WHERE action_id=p.id)
        AND NOT EXISTS (SELECT FROM platform_action_reviews WHERE action_id=p.id)
        AND NOT EXISTS (SELECT FROM platform_execution_usage WHERE organization_id=p.organization_id AND operation_id=p.id)
      ORDER BY p.created_at,p.id LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF c,p SKIP LOCKED` : tx``}`;
    if (apply && rows.length) {
      const ids = rows.map((row) => row.id);
      await tx`DELETE FROM platform_action_attempts WHERE action_id IN ${tx(ids)}`;
      await tx`DELETE FROM platform_action_transitions WHERE action_id IN ${tx(ids)}`;
      const deleted = await tx`DELETE FROM platform_actions WHERE id IN ${tx(ids)}`;
      if (deleted.count !== ids.length) throw Error('Incomplete action retention batch');
    }
    return { applied: apply, actions: rows.length };
  });
}
