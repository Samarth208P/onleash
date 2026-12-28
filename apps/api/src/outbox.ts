import { randomUUID } from 'node:crypto';
import { verifyEnvelope } from '@leash/identity';
import { ApiError } from './errors.js';
import type { SignedEnvelope, DeliveryPayload, ResultPayload } from '@leash/shared';
import type { Database } from './database.js';
import { postWebhook } from './egress.js';

export async function deadDeliveries(sql: Database, org: string, limit: number, before?: string) {
  const rows =
    await sql`SELECT b.id AS delivery_id,b.request_id,b.run_id,b.created_at,b.attempts,b.last_status,b.retried_at
    FROM outbox b JOIN agent_requests r ON r.id=b.request_id
    WHERE r.organization_id=${org} AND b.state='dead'
    ${before ? sql`AND (b.created_at,b.id)<(SELECT anchor.created_at,anchor.id FROM outbox anchor JOIN agent_requests scope ON scope.id=anchor.request_id WHERE anchor.id=${before} AND scope.organization_id=${org})` : sql``}
    ORDER BY b.created_at DESC,b.id DESC LIMIT ${limit + 1}`;
  return {
    items: rows.slice(0, limit),
    next_cursor: rows.length > limit ? rows[limit - 1]?.delivery_id : null,
  };
}

export async function retryDelivery(
  sql: Database,
  org: string,
  id: string,
  jwks: Parameters<typeof verifyEnvelope>[1],
) {
  const denied = () =>
    new ApiError(409, 'retry_unavailable', 'Delivery is no longer eligible for recovery');
  await sql.begin(async (tx) => {
    // Match withdrawal's lock order. A withdrawal racing recovery either
    // prevents admission or retires the newly queued delivery.
    const [row] = await tx<{ request_id: string; run_id: string; envelope: SignedEnvelope }[]>`
      SELECT b.request_id,b.run_id,b.envelope FROM outbox b JOIN agent_requests r ON r.id=b.request_id
      WHERE b.id=${id} AND r.organization_id=${org} AND b.envelope IS NOT NULL FOR UPDATE OF r`;
    if (!row) throw new ApiError(404, 'not_found', 'Delivery not found');
    let expiry: Date;
    try {
      const payload = verifyEnvelope<DeliveryPayload>(row.envelope, jwks);
      const report = verifyEnvelope<ResultPayload>(payload.result, jwks);
      expiry = new Date(report.expires_at);
      if (
        payload.delivery_id !== id ||
        payload.request_id !== row.request_id ||
        payload.organization_id !== org ||
        report.request_id !== row.request_id ||
        report.organization_id !== org ||
        report.run_id !== row.run_id ||
        !Number.isFinite(expiry.getTime())
      )
        throw denied();
    } catch {
      throw denied();
    }
    const queued =
      await tx`UPDATE outbox b SET state='pending',retried_at=now(),retry_attempt=b.attempts+1,
      retry_expires_at=${expiry},next_attempt_at=now(),lease_token=NULL,lease_until=NULL
      FROM agent_requests r JOIN organizations o ON o.id=r.organization_id
      JOIN consent_records c ON c.request_id=r.id AND c.organization_id=o.id
      WHERE b.id=${id} AND b.state='dead' AND b.envelope IS NOT NULL AND b.retried_at IS NULL AND r.id=b.request_id AND o.id=${org}
      AND NOT o.disabled AND NOT workspace_suspended(o.id) AND c.revoked_at IS NULL AND r.latest_run_id=b.run_id AND b.url=r.input->>'webhook_url'
      AND least(c.expires_at,r.deadline,${expiry}::timestamptz)>clock_timestamp()
      RETURNING b.id`;
    if (!queued.length) throw denied();
  });
}

export async function deliverOnce(sql: Database, send = postWebhook, random = Math.random) {
  const lease = randomUUID();
  const [delivery] = await sql<
    {
      id: string;
      url: string;
      envelope: SignedEnvelope;
      attempts: number;
      retry_attempt: number | null;
    }[]
  >`UPDATE outbox
    SET state = 'delivering', lease_token = ${lease}, lease_until = now() + interval '30 seconds', attempts = attempts + 1
    WHERE id = (SELECT b.id FROM outbox b JOIN agent_requests r ON r.id=b.request_id
      WHERE ((b.state = 'pending' AND b.next_attempt_at <= now()) OR (b.state = 'delivering' AND b.lease_until < now()))
      AND NOT workspace_suspended(r.organization_id)
      ORDER BY b.next_attempt_at FOR UPDATE OF b SKIP LOCKED LIMIT 1) RETURNING *`;
  if (!delivery) return false;
  let status = 0;
  try {
    // A reclaimed manual lease must never authorize an additional send.
    const [active] =
      await sql`SELECT 1 FROM outbox b JOIN agent_requests r ON r.id=b.request_id JOIN organizations o ON o.id=r.organization_id
 WHERE b.id=${delivery.id} AND b.lease_token=${lease} AND b.lease_until>clock_timestamp() AND NOT o.disabled
 AND b.url=r.input->>'webhook_url' AND NOT EXISTS(SELECT 1 FROM consent_records c WHERE c.request_id=r.id AND c.revoked_at IS NOT NULL)
 AND (b.retry_attempt IS NULL OR (b.attempts=b.retry_attempt AND r.latest_run_id=b.run_id
   AND EXISTS(SELECT 1 FROM consent_records c WHERE c.request_id=r.id AND c.organization_id=o.id
     AND c.revoked_at IS NULL AND least(c.expires_at,r.deadline,b.retry_expires_at)>clock_timestamp())))`;
    if (!active) {
      await sql`UPDATE outbox SET state='dead',lease_token=NULL,lease_until=NULL WHERE id=${delivery.id} AND lease_token=${lease}`;
      return true;
    }
    if (delivery.retry_attempt !== null || delivery.attempts <= 8)
      status = await send(delivery.url, JSON.stringify(delivery.envelope), delivery.id);
  } catch {
    /* no provider URLs or secrets in logs */
  }
  const delivered = status >= 200 && status < 300;
  const retryable =
    status === 0 || status === 408 || status === 425 || status === 429 || status >= 500;
  const state = delivered
    ? 'delivered'
    : delivery.retry_attempt !== null || delivery.attempts >= 8 || !retryable
      ? 'dead'
      : 'pending';
  const backoffMs =
    Math.min(3600_000, 5000 * 2 ** (delivery.attempts - 1)) * (0.8 + random() * 0.4);
  await sql`UPDATE outbox SET state = ${state}, last_status = ${status || null}, lease_token=NULL, lease_until = NULL,
    next_attempt_at = now() + ${Math.ceil(backoffMs)} * interval '1 millisecond'
    WHERE id = ${delivery.id} AND lease_token = ${lease} AND state = 'delivering' AND lease_until > now()`;
  return true;
}
