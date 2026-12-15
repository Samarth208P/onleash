'use server';
import { z } from 'zod';
import { evaluateAdmission, verifyReport } from '../server/admission';
import { envelopeSchema, trustedKeys } from '../server/trust';

export async function inspectResult(raw: string, organizationId: string, requestId: string) {
  if (
    typeof raw !== 'string' ||
    raw.length > 280000 ||
    !z.string().uuid().safeParse(organizationId).success ||
    !z.string().uuid().safeParse(requestId).success
  )
    return {
      ok: false as const,
      error: 'Enter both expected IDs and a signed result under 280 KB.',
    };
  try {
    const result = envelopeSchema.parse(JSON.parse(raw));
    const jwks = await trustedKeys();
    const verify = () => verifyReport(result, jwks, organizationId, requestId);
    const v = verify();
    const admission = await evaluateAdmission(result, v, verify);
    return {
      ok: true as const,
      data: {
        admission: admission.message,
        reference: v.reference,
        expires: v.expires_at,
        run: v.run_id,
      },
    };
  } catch {
    return {
      ok: false as const,
      error:
        'Could not verify the report. Check the trusted API connection, expected IDs, signature, freshness and required outcomes.',
    };
  }
}
