import type { Database } from './database.js';
import { retentionOptions, type RetentionOptions } from './retention-options.js';

export async function receiptRetention(
  sql: Database,
  owner: string,
  agent: string,
  workspace: string,
  options: RetentionOptions & { workspaceHold?: boolean } = {},
) {
  const { apply, batch } = retentionOptions(options, 'Agent');
  if (apply && options.workspaceHold !== false) throw Error('Workspace hold review required');
  return sql.begin(async (tx) => {
    // Start both clocks only once the receipt and verified transition exist.
    const rows = await tx<{ action_id: string; expired: boolean }[]>`
      SELECT r.action_id,greatest(r.created_at,t.finished)<=now()-interval '720 hours' AS expired
      FROM platform_action_receipts r
      JOIN platform_actions p ON p.id=r.action_id
      JOIN platform_agents a ON a.id=p.agent_id
      JOIN LATERAL (
        SELECT max(created_at) AS finished FROM platform_action_transitions
        WHERE action_id=p.id AND state='verified'
      ) t ON t.finished IS NOT NULL
      WHERE a.owner=${owner} AND a.id=${agent} AND p.organization_id=${workspace}
        AND p.state='verified' AND p.lease_token IS NULL AND p.lease_until IS NULL
        AND greatest(r.created_at,t.finished)<=now()-interval '336 hours'
        AND (r.receipt ?| array['title','description']
          OR greatest(r.created_at,t.finished)<=now()-interval '720 hours')
      ORDER BY greatest(r.created_at,t.finished),r.action_id LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF p,r SKIP LOCKED` : tx``}`;
    const redact = rows.filter((r) => !r.expired).map((r) => r.action_id);
    const expire = rows.filter((r) => r.expired).map((r) => r.action_id);
    if (apply && redact.length)
      await tx`UPDATE platform_action_receipts SET receipt=receipt-'title'-'description'
        WHERE action_id IN ${tx(redact)}`;
    if (apply && expire.length)
      await tx`DELETE FROM platform_action_receipts WHERE action_id IN ${tx(expire)}`;
    return { applied: apply, redacted: redact.length, expired: expire.length };
  });
}
