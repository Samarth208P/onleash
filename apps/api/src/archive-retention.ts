import type { Database } from './database.js';
import { retentionOptions, type RetentionOptions } from './retention-options.js';

export async function archiveRetention(
  sql: Database,
  workspace: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
  return sql.begin(async (tx) => {
    const label = 'Archived workspace ' + workspace.slice(0, 8).toLowerCase();
    const [archive] = await tx<
      { rename: boolean }[]
    >`SELECT name<>${label} AS rename FROM organizations
      WHERE id=${workspace} AND disabled AND archived_at<=now()-interval '336 hours'
      ${apply ? tx`FOR UPDATE SKIP LOCKED` : tx``}`;
    if (!archive) return { applied: apply, names: 0, memberships: 0 };

    // Owners retain read-only history. Setup and transfer rows have cascading
    // foreign keys, so leave their memberships until dedicated cleanup runs.
    const members = await tx<{ subject: string }[]>`SELECT m.subject FROM platform_memberships m
      WHERE m.organization_id=${workspace} AND m.role IN ('admin','member')
        AND NOT EXISTS (SELECT FROM platform_github_setup s
          WHERE s.organization_id=m.organization_id AND s.actor=m.subject)
        AND NOT EXISTS (SELECT FROM platform_transfers t
          WHERE t.organization_id=m.organization_id AND m.subject IN (t.sender,t.recipient))
      ORDER BY m.subject LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF m SKIP LOCKED` : tx``}`;
    if (apply && archive.rename)
      await tx`UPDATE organizations SET name=${label} WHERE id=${workspace}`;
    if (apply && members.length)
      await tx`DELETE FROM platform_memberships WHERE organization_id=${workspace}
        AND role IN ('admin','member') AND subject IN ${tx(members.map((member) => member.subject))}`;
    return { applied: apply, names: Number(archive.rename), memberships: members.length };
  });
}
