import { retentionOptions, type RetentionOptions } from './retention-options.js';
import type { Database } from './database.js';

export async function recoveryRetention(
  sql: Database,
  account: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Account');
  return sql.begin(async (tx) => {
    if (apply) {
      const [access] =
        await tx`SELECT has_table_privilege('platform_recovery_events','DELETE') AS allowed`;
      if (!access?.allowed) throw Error('Maintenance access required');
      await tx`SELECT set_config('onleash.recovery_retention',${account}::uuid::text,true)`;
    }
    const rows = await tx<{ id: string }[]>`SELECT id FROM platform_recovery_events
      WHERE account_id=${account} AND outcome='suspended' AND created_at<=now()-interval '720 hours'
      ORDER BY created_at,id LIMIT ${batch} ${apply ? tx`FOR UPDATE SKIP LOCKED` : tx``}`;
    if (apply && rows.length) {
      await tx`DELETE FROM platform_recovery_events WHERE account_id=${account}
        AND id IN ${tx(rows.map((row) => row.id))}`;
    }
    return { applied: apply, claims: rows.length };
  });
}
