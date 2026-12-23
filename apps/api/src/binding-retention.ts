import type { Database } from './database.js';
import { retentionOptions, type RetentionOptions } from './retention-options.js';

export async function bindingRetention(
  sql: Database,
  workspace: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
  return sql.begin(async (tx) => {
    // A disabled workspace can be temporary. Only an archive releases a live
    // installation. Never remove the binding that an action digest refers to.
    const rows = await tx<{ id: string; active: boolean }[]>`
      SELECT b.id,b.revoked_at IS NULL AS active
      FROM organizations o JOIN platform_github_bindings b ON b.organization_id=o.id
      WHERE o.id=${workspace} AND (
        (b.revoked_at IS NULL AND o.archived_at IS NOT NULL)
        OR (b.revoked_at<=now()-interval '336 hours'
          AND (b.authorized_by IS NULL OR b.revoked_at<=now()-interval '720 hours')
          AND NOT EXISTS (SELECT FROM platform_actions p WHERE p.organization_id=o.id
            AND split_part(p.installation,':',1)=b.app_id::text
            AND split_part(p.installation,':',2)=b.installation_id::text
            AND split_part(p.installation,':',3) IN ('',b.id::text))))
      ORDER BY b.revoked_at NULLS FIRST,b.id LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF o,b SKIP LOCKED` : tx``}`;
    const revoke = rows.filter((row) => row.active).map((row) => row.id);
    const expire = rows.filter((row) => !row.active).map((row) => row.id);
    if (apply && revoke.length)
      await tx`UPDATE platform_github_bindings SET revoked_at=clock_timestamp()
        WHERE id IN ${tx(revoke)} AND revoked_at IS NULL`;
    if (apply && expire.length)
      await tx`DELETE FROM platform_github_bindings WHERE id IN ${tx(expire)} AND revoked_at IS NOT NULL`;
    return { applied: apply, revoked: revoke.length, expired: expire.length };
  });
}
