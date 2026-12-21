import { z } from 'zod';
import type { Database } from './database.js';

const id = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());
const reference = z.string().regex(/^CASE-[1-9][0-9]{0,11}$/);
const command = z.union([
  z.tuple([z.literal('status'), id]),
  z.tuple([
    z.literal('suspend'),
    id,
    z.enum(['abuse', 'capacity', 'security', 'maintenance']),
    reference,
  ]),
  z.tuple([z.literal('resume'), id, id, reference, z.literal('--reviewed')]),
]);

// A named operator connection supplies session_user. The API and worker cannot append records.
export async function workspaceControl(sql: Database, argv: string[]) {
  const parsed = command.safeParse(argv);
  if (!parsed.success)
    throw Error(
      'Expected workspace status <id>, suspend <id> <reason> CASE-<number>, or resume <id> <suspension-id> CASE-<number> --reviewed',
    );
  const [operation, workspace, detail, ticket] = parsed.data;
  return sql.begin(async (tx) => {
    if (operation !== 'status') {
      // Serialize with dispatch claims and the final pre-publication check.
      const cursor =
        await tx`SELECT singleton FROM platform_action_cursor WHERE singleton FOR UPDATE`;
      if (!cursor.length) throw Error('Missing action scheduler cursor');
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'workspace-status:' + workspace},0))`;
    }
    const [org] = await tx`SELECT disabled FROM organizations WHERE id=${workspace}`;
    if (!org) throw Error('Unknown workspace');
    const latest = async () => {
      const [row] = await tx`SELECT id,suspended,reason,actor,case_ref,reviewed_id,created_at
      FROM platform_workspace_controls WHERE organization_id=${workspace} ORDER BY sequence DESC LIMIT 1`;
      return {
        workspace,
        disabled: org.disabled,
        suspended: row?.suspended ?? false,
        event: row ?? null,
      };
    };
    const current = await latest();
    if (operation === 'status') return current;
    if (operation === 'suspend' && current.suspended) return current;
    if (operation === 'resume' && (!current.suspended || current.event?.id !== detail))
      throw Error('Suspension changed. Review the latest event before resuming.');
    await tx`INSERT INTO platform_workspace_controls(organization_id,suspended,reason,case_ref,reviewed_id)
   VALUES(${workspace},${operation === 'suspend'},${operation === 'suspend' ? detail : 'cleared'},${ticket},${operation === 'resume' ? detail : null})`;
    return latest();
  });
}
