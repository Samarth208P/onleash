import { randomUUID } from 'node:crypto';
import type { SignedEnvelope } from '@onleash/shared';
import type { Database } from './database.js';
import { postWebhook } from './egress.js';

export async function deliverOnce(sql: Database, send = postWebhook, random = Math.random) {
  const lease = randomUUID();
  const [delivery] = await sql<
    { id: string; url: string; envelope: SignedEnvelope; attempts: number }[]
  >`UPDATE outbox
    SET state = 'delivering', lease_token = ${lease}, lease_until = now() + interval '30 seconds', attempts = attempts + 1
    WHERE id = (SELECT id FROM outbox WHERE (state = 'pending' AND next_attempt_at <= now()) OR (state = 'delivering' AND lease_until < now())
      ORDER BY next_attempt_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`;
  if (!delivery) return false;
  let status = 0;
  try {
    // A reclaimed lease may have crashed during its last permitted send. Do not send a ninth time.
    if (delivery.attempts <= 8)
      status = await send(delivery.url, JSON.stringify(delivery.envelope), delivery.id);
  } catch {
    /* no provider URLs or secrets in logs */
  }
  const delivered = status >= 200 && status < 300;
  const retryable =
    status === 0 || status === 408 || status === 425 || status === 429 || status >= 500;
  const state = delivered ? 'delivered' : delivery.attempts >= 8 || !retryable ? 'dead' : 'pending';
  const backoffMs =
    Math.min(3600_000, 5000 * 2 ** (delivery.attempts - 1)) * (0.8 + random() * 0.4);
  await sql`UPDATE outbox SET state = ${state}, last_status = ${status || null}, lease_until = NULL,
    next_attempt_at = now() + ${Math.ceil(backoffMs)} * interval '1 millisecond'
    WHERE id = ${delivery.id} AND lease_token = ${lease} AND state = 'delivering' AND lease_until > now()`;
  return true;
}
