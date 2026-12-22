import type { Database } from './database.js';

// Operator only. Connection events require separate workspace hold review.
export async function agentAuditRetention(
  sql: Database,
  owner: string,
  agent: string,
  options: { mode?: 'preview' | 'apply'; batch?: number; hold?: boolean } = {},
) {
  const { mode = 'preview', batch = 100, hold = true } = options;
  if (!Number.isInteger(batch) || batch < 1 || batch > 500) throw Error('Invalid retention batch');
  const apply = mode === 'apply';
  if (apply && hold !== false) throw Error('Agent hold review required');
  return sql.begin(async (tx) => {
    // Freeze history for unresolved work. Changes during completed work
    // must also outlive the resolution window.
    // Missing completion evidence cannot establish a safe expiry date.
    const rows = await tx<{ id: string }[]>`SELECT h.id FROM platform_agent_audit h
      JOIN platform_agents a ON a.id=h.agent_id
      WHERE a.owner=${owner} AND a.id=${agent} AND h.connection_id IS NULL
        AND h.event IN ('registered','key_rotated','paused','resumed','enabled','disabled')
        AND h.occurred_at <= now()-interval '720 hours'
        AND NOT EXISTS (
          SELECT FROM platform_jobs j WHERE j.agent_id=a.id
          AND (j.state NOT IN ('succeeded','failed','cancelled') OR j.finished_at IS NULL
               OR (j.created_at<=h.occurred_at AND j.finished_at>now()-interval '720 hours')))
        AND NOT EXISTS (
          SELECT FROM platform_actions x WHERE x.agent_id=a.id
          AND (x.state NOT IN ('verified','failed','cancelled','expired','rejected')
            OR (x.created_at<=h.occurred_at AND NOT EXISTS (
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
