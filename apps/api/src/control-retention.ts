import type { Database } from './database.js';
import { retentionOptions, type RetentionOptions } from './retention-options.js';

export async function controlRetention(
  sql: Database,
  workspace: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
  return sql.begin(async (tx) => {
    // Preserve the latest decision even after clearance. An outstanding
    // provider write can still require the operator's case history.
    const pairs = await tx<{ stop: string; resume: string }[]>`SELECT s.id AS stop,r.id AS resume
      FROM platform_workspace_controls s JOIN platform_workspace_controls r
        ON r.reviewed_id=s.id AND r.organization_id=s.organization_id AND r.sequence>s.sequence
      WHERE s.organization_id=${workspace} AND s.suspended AND NOT r.suspended
        AND greatest(s.created_at,r.created_at)<=now()-interval '720 hours'
        AND EXISTS (SELECT FROM platform_workspace_controls later
          WHERE later.organization_id=s.organization_id AND later.sequence>r.sequence)
        AND NOT EXISTS (SELECT FROM platform_actions a WHERE a.organization_id=s.organization_id
          AND a.state IN ('running','unknown','manual_review'))
      ORDER BY r.sequence LIMIT ${batch} ${apply ? tx`FOR UPDATE OF s,r SKIP LOCKED` : tx``}`;
    if (apply && pairs.length) {
      await tx`SELECT set_config('onleash.control_retention',${workspace}::uuid::text,true)`;
      const ids = pairs.flatMap(({ stop, resume }) => [stop, resume]);
      const deleted = await tx`DELETE FROM platform_workspace_controls
        WHERE organization_id=${workspace} AND id IN ${tx(ids)}`;
      if (deleted.count !== ids.length) throw Error('Incomplete workspace control retention batch');
    }
    return { applied: apply, pairs: pairs.length };
  });
}
