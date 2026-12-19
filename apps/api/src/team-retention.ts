import type { Database } from './database.js';

// Maintenance only. No HTTP route, worker schedule or runtime privilege changes.
// The caller must exclude held workspaces before authorizing any batch.
export async function teamRetention(
  sql: Database,
  organization: string,
  options: { mode?: 'preview' | 'apply'; batch?: number; hold?: boolean } = {},
) {
  const { mode = 'preview', batch = 100, hold = true } = options;
  if (!Number.isInteger(batch) || batch < 1 || batch > 500) throw Error('Invalid retention batch');
  if (mode === 'apply' && hold !== false) throw Error('Workspace hold review required');
  return sql.begin(async (tx) => {
    const apply = mode === 'apply';
    const lock = apply ? tx`FOR UPDATE SKIP LOCKED` : tx``;
    const invites = await tx<{ id: string }[]>`SELECT id FROM platform_invitations
 WHERE organization_id=${organization} AND expires_at <= now()-interval '336 hours'
 ORDER BY expires_at,id LIMIT ${batch} ${lock}`;
    const offers = await tx<{ id: string }[]>`SELECT id FROM platform_transfers
 WHERE organization_id=${organization} AND expires_at <= now()-interval '336 hours'
 LIMIT 1 ${lock}`;
    const history = await tx<{ id: string }[]>`SELECT id FROM platform_team_history
 WHERE organization_id=${organization} AND created_at <= now()-interval '720 hours'
 ORDER BY created_at,id LIMIT ${batch} ${lock}`;
    if (apply) {
      if (invites.length)
        await tx`DELETE FROM platform_invitations WHERE organization_id=${organization} AND id IN ${tx(invites.map((row) => row.id))}`;
      if (offers.length)
        await tx`DELETE FROM platform_transfers WHERE organization_id=${organization} AND id=${offers[0]!.id}`;
      if (history.length)
        await tx`DELETE FROM platform_team_history WHERE organization_id=${organization} AND id IN ${tx(history.map((row) => row.id))}`;
    }
    return {
      applied: apply,
      invitations: invites.length,
      transfers: offers.length,
      history: history.length,
    };
  });
}
