import type { TransactionSql } from 'postgres';
import type { Database } from './database.js';
import { retentionOptions, type RetentionOptions } from './retention-options.js';

// The calling query joins platform_connections as c and locks it on apply.
// Keep the operation's replay record while any usable credential remains.
export function closedGrant(tx: TransactionSql) {
  return tx`least(c.revoked_at,c.expires_at)<=now()-interval '720 hours'
    AND NOT EXISTS (SELECT FROM platform_tokens WHERE connection_id=c.id AND expires_at>now())
    AND NOT EXISTS (SELECT FROM platform_codes WHERE connection_id=c.id AND consumed_at IS NULL AND expires_at>now())`;
}

export async function grantRetention(
  sql: Database,
  owner: string,
  agent: string,
  workspace: string,
  options: RetentionOptions & { workspaceHold?: boolean } = {},
) {
  const { apply, batch } = retentionOptions(options, 'Agent');
  if (apply && options.workspaceHold !== false) throw Error('Workspace hold review required');
  return sql.begin(async (tx) => {
    // The unique (event_id,agent_id) prevents rejoining an open event.
    // Audit history references the grant without a foreign key.
    const rows = await tx<{ id: string }[]>`SELECT c.id FROM platform_connections c
      JOIN platform_events e ON e.id=c.event_id
      JOIN platform_agents a ON a.id=c.agent_id
      WHERE e.organization_id=${workspace} AND a.owner=${owner} AND a.id=${agent}
        AND least(e.closed_at,e.expires_at)<=now()
        AND least(c.revoked_at,c.expires_at)<=now()-interval '720 hours'
        AND NOT EXISTS (SELECT FROM platform_agent_audit WHERE connection_id=c.id)
        AND NOT EXISTS (SELECT FROM platform_tokens WHERE connection_id=c.id)
        AND NOT EXISTS (SELECT FROM platform_codes WHERE connection_id=c.id)
        AND NOT EXISTS (SELECT FROM platform_actions WHERE connection_id=c.id)
        AND NOT EXISTS (SELECT FROM platform_jobs WHERE connection_id=c.id)
        AND NOT EXISTS (SELECT FROM platform_decisions WHERE connection_id=c.id)
      ORDER BY c.created_at,c.id LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF e,c SKIP LOCKED` : tx``}`;
    if (apply && rows.length)
      await tx`DELETE FROM platform_connections WHERE id IN ${tx(rows.map((row) => row.id))}`;
    return { applied: apply, grants: rows.length };
  });
}

export async function eventRetention(
  sql: Database,
  workspace: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
  return sql.begin(async (tx) => {
    const rows = await tx<{ id: string }[]>`SELECT e.id FROM platform_events e
      WHERE e.organization_id=${workspace}
        AND least(e.closed_at,e.expires_at)<=now()-interval '336 hours'
        AND NOT EXISTS (SELECT FROM platform_connections WHERE event_id=e.id)
        AND NOT EXISTS (SELECT FROM platform_connect_sessions WHERE event_id=e.id)
      ORDER BY e.created_at,e.id LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF e SKIP LOCKED` : tx``}`;
    if (apply && rows.length)
      await tx`DELETE FROM platform_events WHERE id IN ${tx(rows.map((row) => row.id))}`;
    return { applied: apply, events: rows.length };
  });
}
