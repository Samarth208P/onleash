import type { Database } from './database.js';

// Maintenance only. Successful delivery no longer needs its transport payload.
// Keep a minimal row for run-level replay suppression. Dead and active deliveries
// require separate reconciliation before their payloads can expire.
export async function deliveryRetention(
  sql: Database,
  organization: string,
  options: { mode?: 'preview' | 'apply'; batch?: number; hold?: boolean } = {},
) {
  const { mode = 'preview', batch = 100, hold = true } = options;
  if (!Number.isInteger(batch) || batch < 1 || batch > 500) throw Error('Invalid retention batch');
  const apply = mode === 'apply';
  if (apply && hold !== false) throw Error('Workspace hold review required');
  return sql.begin(async (tx) => {
    const deliveries = await tx<{ id: string }[]>`SELECT b.id FROM outbox b
      JOIN agent_requests r ON r.id=b.request_id
      WHERE r.organization_id=${organization} AND b.state='delivered' AND b.content_expired_at IS NULL
        AND b.delivered_at<=now()-interval '336 hours'
      ORDER BY b.delivered_at,b.id LIMIT ${batch} ${apply ? tx`FOR UPDATE OF b SKIP LOCKED` : tx``}`;
    if (apply && deliveries.length)
      await tx`UPDATE outbox SET url='',envelope='{}',attempts=0,last_status=NULL,content_expired_at=clock_timestamp(),
        next_attempt_at=delivered_at,lease_token=NULL,lease_until=NULL,
        retried_at=NULL,retry_attempt=NULL,retry_expires_at=NULL
        WHERE state='delivered' AND id IN ${tx(deliveries.map((row) => row.id))}`;
    return { applied: apply, deliveries: deliveries.length };
  });
}
