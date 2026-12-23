import type { Database } from './database.js';
import { retentionOptions, type RetentionOptions } from './retention-options.js';

export async function checkHistoryRetention(
  sql: Database,
  workspace: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
  return sql.begin(async (tx) => {
    // A refresh can cover only some checks. Preserve the last observation of
    // each name, including ties used by readers that order on creation time.
    const superseded = tx`EXISTS (
      SELECT FROM check_runs newer JOIN check_outcomes replacement ON replacement.run_id=newer.id
      WHERE newer.request_id=c.request_id AND newer.state='completed'
        AND newer.created_at>c.created_at AND replacement.name=o.name
    )`;
    const rows = await tx<{ id: string }[]>`
      SELECT c.id FROM check_runs c JOIN agent_requests r ON r.id=c.request_id
      JOIN check_runs latest ON latest.id=r.latest_run_id AND latest.request_id=r.id
      WHERE r.organization_id=${workspace} AND r.state='completed' AND latest.state='completed'
        AND c.state='completed' AND c.id<>latest.id AND c.created_at<latest.created_at
        AND c.completed_at<=now()-interval '720 hours'
        AND NOT EXISTS (SELECT FROM check_runs active WHERE active.request_id=r.id AND active.state IN ('queued','running'))
        AND NOT EXISTS (SELECT FROM outbox b WHERE b.run_id=c.id
          AND (b.state<>'delivered' OR b.content_expired_at IS NULL OR b.delivered_at IS NULL
            OR b.delivered_at>now()-interval '720 hours'))
        AND (c.result IS NOT NULL OR EXISTS (SELECT FROM check_outcomes o WHERE o.run_id=c.id AND ${superseded}))
      ORDER BY c.completed_at,c.id LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF c,r SKIP LOCKED` : tx``}`;
    if (apply && rows.length) {
      const ids = rows.map((row) => row.id);
      await tx`DELETE FROM check_outcomes o USING check_runs c
        WHERE c.id=o.run_id AND c.id IN ${tx(ids)} AND ${superseded}`;
      await tx`UPDATE check_runs SET result=NULL WHERE id IN ${tx(ids)} AND result IS NOT NULL`;
    }
    return { applied: apply, runs: rows.length };
  });
}
