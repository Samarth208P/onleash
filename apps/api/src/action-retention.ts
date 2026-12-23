import type { Database } from './database.js';
import { closedGrant } from './retention-grant.js';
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
        AND ${closedGrant(tx)}
        AND p.created_at<=now()-interval '720 hours'
        AND ((p.state IN ('verified','failed','cancelled','expired','rejected')
              AND NOT EXISTS (SELECT FROM platform_action_reviews WHERE action_id=p.id))
          OR (p.state='manual_review' AND review_expired(p.id)))
        AND p.lease_token IS NULL AND p.lease_until IS NULL
        AND EXISTS (SELECT FROM platform_action_transitions WHERE action_id=p.id AND state=p.state)
        AND NOT EXISTS (SELECT FROM platform_action_transitions WHERE action_id=p.id AND created_at>now()-interval '720 hours')
        AND NOT EXISTS (SELECT FROM platform_action_attempts WHERE action_id=p.id AND created_at>now()-interval '720 hours')
        AND NOT EXISTS (SELECT FROM platform_action_receipts WHERE action_id=p.id)
        AND NOT EXISTS (SELECT FROM platform_execution_usage WHERE organization_id=p.organization_id AND operation_id=p.id)
      ORDER BY p.created_at,p.id LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF c,p SKIP LOCKED` : tx``}`;
    if (apply && rows.length) {
      const ids = rows.map((row) => row.id);
      await tx`SELECT set_config('onleash.review_retention',${workspace}::uuid::text,true)`;
      await tx`DELETE FROM platform_action_reviews WHERE action_id IN ${tx(ids)} AND outcome='inconclusive'`;
      await tx`DELETE FROM platform_action_reviews WHERE action_id IN ${tx(ids)} AND outcome<>'inconclusive'`;
      await tx`DELETE FROM platform_action_attempts WHERE action_id IN ${tx(ids)}`;
      await tx`DELETE FROM platform_action_transitions WHERE action_id IN ${tx(ids)}`;
      const deleted = await tx`DELETE FROM platform_actions WHERE id IN ${tx(ids)}`;
      if (deleted.count !== ids.length) throw Error('Incomplete action retention batch');
    }
    return { applied: apply, actions: rows.length };
  });
}
