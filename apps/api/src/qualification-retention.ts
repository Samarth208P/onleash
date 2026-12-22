import type { Database } from './database.js';
import { retentionOptions, type RetentionOptions } from './retention-options.js';

// Only redundant setup data can expire here. Approval steps are also used
// during reconciliation and must follow the separate evidence policy.
export async function qualificationRetention(
  sql: Database,
  organization: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
  return sql.begin(async (tx) => {
    const candidates = await tx<{ request_id: string; name: string }[]>`
      SELECT s.request_id,s.name FROM steps s
      JOIN agent_requests r ON r.id=s.request_id
      JOIN agents a ON a.request_id=r.id
      JOIN check_runs c ON c.id=r.latest_run_id AND c.request_id=r.id
      WHERE r.organization_id=${organization} AND r.state='completed' AND c.state='completed'
        AND c.completed_at<=now()-interval '336 hours'
        AND s.completed_at<=now()-interval '336 hours'
        AND (s.name IN ('provision','challenge:wallet','challenge:agent') OR s.name LIKE 'wallet:%')
        AND NOT EXISTS (SELECT 1 FROM check_runs q WHERE q.request_id=r.id AND q.state IN ('queued','running'))
      ORDER BY c.completed_at,s.request_id,s.name LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF r,s SKIP LOCKED` : tx``}`;
    if (apply && candidates.length)
      await tx`DELETE FROM steps WHERE (request_id,name) IN (
        SELECT request_id,name FROM jsonb_to_recordset(${tx.json(candidates)}) AS selected(request_id uuid,name text)
      )`;
    return { applied: apply, steps: candidates.length };
  });
}
