import { verifyEnvelope } from '@onleash/identity';
import { z } from 'zod';
import {
  evaluateAdmission,
  notQualified,
  verifyAuthentic,
  verifyReport,
  type Admission,
  type Verified,
} from './admission';
import type { PortalStore } from './store';
import { envelopeSchema, trustedKeys } from './trust';

const deliverySchema = z
  .object({
    version: z.literal('1'),
    delivery_id: z.string().uuid(),
    request_id: z.string().uuid(),
    organization_id: z.string().uuid(),
    created_at: z.string().datetime(),
    result: envelopeSchema,
  })
  .strict();

export const maxWebhookBytes = 600_000;
export type WebhookReply = { status: number; body: Record<string, unknown> };
const reply = (status: number, body: Record<string, unknown>): WebhookReply => ({ status, body });

/**
 * onleash retries 408/425/429/5xx and treats every other status as final. Reply 503 only when a
 * retry could succeed (keys, store, receiver configuration or chain evidence unavailable): such a
 * delivery is not recorded, so its retry is evaluated again. A bad signature, a foreign
 * organization or an unauthentic report is final and changes nothing. An authentic run that does
 * not qualify is final too, and is recorded as a locked decision so it replaces an older unlock.
 */
export async function receiveWebhook(
  raw: string,
  headerDeliveryId: string | null,
  store: PortalStore | null,
  organizationId: string | undefined,
): Promise<WebhookReply> {
  if (!store || !organizationId || !z.string().uuid().safeParse(organizationId).success)
    return reply(503, { error: 'receiver_not_configured' });
  if (raw.length > maxWebhookBytes) return reply(413, { error: 'too_large' });
  let outer;
  try {
    outer = envelopeSchema.parse(JSON.parse(raw));
  } catch {
    return reply(400, { error: 'malformed' });
  }
  let jwks;
  try {
    jwks = await trustedKeys();
  } catch {
    return reply(503, { error: 'keys_unavailable' });
  }
  let delivery;
  try {
    delivery = deliverySchema.parse(verifyEnvelope(outer, jwks));
  } catch {
    return reply(401, { error: 'invalid_signature' });
  }
  // The signed delivery ID is authoritative; a different header means the request was altered.
  if (headerDeliveryId && headerDeliveryId !== delivery.delivery_id)
    return reply(400, { error: 'delivery_id_mismatch' });
  if (delivery.organization_id !== organizationId)
    return reply(403, { error: 'wrong_organization' });
  try {
    if (await store.seen(delivery.delivery_id))
      return reply(200, { received: true, duplicate: true });
  } catch {
    return reply(503, { error: 'store_unavailable' });
  }
  // Authenticity first: only a report onleash signed for this request, as its latest run and still
  // inside its validity window, may change the decision. Retries carry identical bytes, so a
  // report that fails here will not improve and is acknowledged without being recorded.
  let v: Verified;
  try {
    v = verifyAuthentic(delivery.result, jwks, organizationId, delivery.request_id);
  } catch {
    return reply(200, { received: true, unlocked: false, reason: 'report_not_accepted' });
  }
  // Then qualification: an authentic run whose required checks did not all pass is a final,
  // locked answer for this request, even when an earlier run had unlocked it.
  const verify = () => verifyReport(delivery.result, jwks, organizationId, delivery.request_id);
  let admission: Admission, qualified: boolean;
  try {
    verify();
    qualified = true;
  } catch {
    qualified = false;
  }
  if (qualified) {
    admission = await evaluateAdmission(delivery.result, v, verify);
    if (admission.status === 'error') return reply(503, { error: 'evidence_unavailable' });
    if (admission.status === 'not_evaluated')
      return reply(503, { error: 'receiver_not_configured' });
  } else admission = notQualified;
  const unlocked = admission.status === 'eligible';
  try {
    await store.record(delivery.delivery_id, {
      request_id: v.request_id,
      run_id: v.run_id,
      unlocked,
      status: admission.status,
      message: admission.message,
      reference: v.reference,
      ens: v.agent?.ens ?? null,
      issued_at: new Date(v.issued_at),
    });
  } catch {
    return reply(503, { error: 'store_unavailable' });
  }
  return reply(200, {
    received: true,
    unlocked,
    ...(qualified ? {} : { reason: 'not_qualified' }),
  });
}
