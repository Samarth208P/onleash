import { retentionOptions, type RetentionOptions } from './retention-options.js';
import type { Database } from './database.js';

// Maintenance only. Successful delivery no longer needs its transport payload.
// Keep a minimal row for run-level replay suppression. Dead and active deliveries
// require separate reconciliation before their payloads can expire.
export async function deliveryRetention(
  sql: Database,
  organization: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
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

// Keep the original scope digest for consent and idempotent create retries.
export async function webhookTargetRetention(
  sql: Database,
  organization: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
  return sql.begin(async (tx) => {
    const targets = await tx<{ id: string }[]>`SELECT r.id FROM agent_requests r
      WHERE r.organization_id=${organization} AND jsonb_typeof(r.input)='object'
        AND r.input ? 'webhook_url' AND r.state<>'provisioning'
        AND greatest(r.deadline,r.setup_expires_at)<=now()-interval '336 hours'
        AND NOT EXISTS (SELECT 1 FROM check_runs c WHERE c.request_id=r.id
          AND (c.state NOT IN ('completed','failed') OR c.completed_at IS NULL
            OR c.completed_at>now()-interval '336 hours'))
        AND NOT EXISTS (SELECT 1 FROM outbox b WHERE b.request_id=r.id
          AND (b.state<>'delivered' OR b.content_expired_at IS NULL))
      ORDER BY r.deadline,r.id LIMIT ${batch} ${apply ? tx`FOR UPDATE OF r SKIP LOCKED` : tx``}`;
    if (apply && targets.length)
      await tx`UPDATE agent_requests SET input=input-'webhook_url'
        WHERE id IN ${tx(targets.map((row) => row.id))}`;
    return { applied: apply, targets: targets.length };
  });
}
