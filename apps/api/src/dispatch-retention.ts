import type { Database } from './database.js';
import { retentionOptions, type RetentionOptions } from './retention-options.js';

// A batch counts complete stop/resume pairs. Never remove the latest decision
// for a scope, even if the last resume is older than the evidence window.
export async function dispatchRetention(
  sql: Database,
  scope: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Dispatch');
  return sql.begin(async (tx) => {
    const pairs = await tx<{ stop_id: string; resume_id: string }[]>`
      SELECT s.id AS stop_id,r.id AS resume_id
      FROM platform_dispatch_events s JOIN platform_dispatch_events r
        ON r.reviewed_stop=s.id AND r.scope=s.scope AND r.sequence>s.sequence
      WHERE s.scope=${scope} AND s.stopped AND NOT r.stopped
        AND greatest(s.created_at,r.created_at)<=now()-interval '720 hours'
        AND EXISTS (SELECT FROM platform_dispatch_events later
          WHERE later.scope=s.scope AND later.sequence>r.sequence)
        AND NOT EXISTS (SELECT FROM platform_actions a
          WHERE ${scope === 'global' ? tx`true` : tx`a.organization_id=${scope}`}
            AND a.state IN ('running','unknown','manual_review'))
      ORDER BY r.sequence LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF s,r SKIP LOCKED` : tx``}`;
    if (apply && pairs.length) {
      const ids = pairs.flatMap((pair) => [pair.stop_id, pair.resume_id]);
      const deleted = await tx`DELETE FROM platform_dispatch_events
        WHERE scope=${scope} AND id IN ${tx(ids)}`;
      if (deleted.count !== ids.length) throw Error('Incomplete dispatch retention batch');
    }
    return { applied: apply, pairs: pairs.length };
  });
}
