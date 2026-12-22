import type { Database } from './database.js';

// Operator-only. The API and worker have no DELETE grant on the ledger.
export async function usageRetention(
  sql: Database,
  organization: string,
  options: { mode?: 'preview' | 'apply'; batch?: number; hold?: boolean } = {},
) {
  const { mode = 'preview', batch = 100, hold = true } = options;
  if (!Number.isInteger(batch) || batch < 1 || batch > 500) throw Error('Invalid retention batch');
  const apply = mode === 'apply';
  if (apply && hold !== false) throw Error('Workspace hold review required');
  return sql.begin(async (tx) => {
    if (apply) {
      const [access] =
        await tx`SELECT has_table_privilege('platform_execution_usage','DELETE') AS allowed`;
      if (!access?.allowed) throw Error('Maintenance access required');
      await tx`SELECT set_config('onleash.usage_retention',${organization}::uuid::text,true)`;
    }
    const rows = await tx<
      { operation_id: string }[]
    >`SELECT operation_id FROM platform_execution_usage
     WHERE organization_id=${organization} AND charged_at<=now()-interval '336 hours'
       AND execution_resolved(organization_id,operation_id,kind)
     ORDER BY charged_at,operation_id LIMIT ${batch} ${apply ? tx`FOR UPDATE SKIP LOCKED` : tx``}`;
    if (apply && rows.length) {
      await tx`DELETE FROM platform_execution_usage WHERE organization_id=${organization}
       AND operation_id IN ${tx(rows.map((row) => row.operation_id))}`;
    }
    return { applied: apply, charges: rows.length };
  });
}
