import type { Database } from './database.js';

type Options = { mode?: 'preview' | 'apply'; batch?: number; hold?: boolean };

export function agentAuditRetention(
  sql: Database,
  owner: string,
  agent: string,
  options: Options = {},
) {
  return retainHistory(sql, owner, agent, options);
}

export async function connectionAuditRetention(
  sql: Database,
  owner: string,
  agent: string,
  organization: string,
  options: Options & { workspaceHold?: boolean } = {},
) {
  if (!organization) throw Error('Workspace required');
  if (options.mode === 'apply' && options.workspaceHold !== false)
    throw Error('Workspace hold review required');
  return retainHistory(sql, owner, agent, options, organization);
}

async function retainHistory(
  sql: Database,
  owner: string,
  agent: string,
  options: Options,
  organization?: string,
) {
  const { mode = 'preview', batch = 100, hold = true } = options;
  if (!Number.isInteger(batch) || batch < 1 || batch > 500) throw Error('Invalid retention batch');
  const apply = mode === 'apply';
  if (apply && hold !== false) throw Error('Agent hold review required');
  return sql.begin(async (tx) => {
    // A closed grant covers all work authorized by it, including later jobs.
    const scope = organization
      ? tx`h.event IN ('connection_granted','connection_revoked')
      AND EXISTS (
        SELECT FROM platform_connections c JOIN platform_events e ON e.id=c.event_id
        WHERE e.organization_id=${organization} AND c.id=h.connection_id AND c.agent_id=a.id
          AND least(c.revoked_at,c.expires_at)<=now()-interval '720 hours'
      )`
      : tx`h.connection_id IS NULL AND h.event IN ('registered','key_rotated','paused','resumed','enabled','disabled')`;
    // Freeze history for unresolved work. Changes during completed work
    // must also outlive the resolution window.
    // Missing completion evidence cannot establish a safe expiry date.
    const rows = await tx<{ id: string }[]>`SELECT h.id FROM platform_agent_audit h
      JOIN platform_agents a ON a.id=h.agent_id
      WHERE a.owner=${owner} AND a.id=${agent} AND ${scope}
        AND h.occurred_at <= now()-interval '720 hours'
        AND NOT EXISTS (
          SELECT FROM platform_jobs j WHERE j.agent_id=a.id AND (h.connection_id IS NULL OR j.connection_id=h.connection_id)
          AND (j.state NOT IN ('succeeded','failed','cancelled') OR j.finished_at IS NULL
               OR ((h.connection_id IS NOT NULL OR j.created_at<=h.occurred_at) AND j.finished_at>now()-interval '720 hours')))
        AND NOT EXISTS (
          SELECT FROM platform_actions x WHERE x.agent_id=a.id AND (h.connection_id IS NULL OR x.connection_id=h.connection_id)
          AND (x.state NOT IN ('verified','failed','cancelled','expired','rejected')
            OR ((h.connection_id IS NOT NULL OR x.created_at<=h.occurred_at) AND NOT EXISTS (
              SELECT FROM platform_action_transitions t WHERE t.action_id=x.id AND t.state=x.state
              HAVING max(t.created_at)<=now()-interval '720 hours'))))
      ORDER BY h.occurred_at,h.id LIMIT ${batch} ${apply ? tx`FOR UPDATE OF h SKIP LOCKED` : tx``}`;
    if (apply && rows.length) {
      await tx`DELETE FROM platform_agent_audit WHERE agent_id=${agent}
        AND id IN ${tx(rows.map((row) => row.id))}`;
    }
    return { applied: apply, events: rows.length };
  });
}
