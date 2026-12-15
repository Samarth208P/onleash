import { resultPayloadSchema, type CheckName } from '@onleash/shared';
import { verifyEnvelope, verifyResult } from '@onleash/identity';
import { z } from 'zod';
import { apiUrl, type Envelope } from './trust';

/** The checks this receiver needs before it admits an agent. */
export const requiredChecks: CheckName[] = [
  'operator_consent',
  'github_access',
  'runtime',
  'sample_task',
  'agent_wallet_control',
];

export type Verified = ReturnType<typeof verifyResult>;

/**
 * Throws unless onleash signed the report, it names this organization and request, it is the
 * request's latest run, and it is inside its validity window. Unlike `verifyReport`, it says
 * nothing about whether the checks passed: an authentic failed run is still an authentic answer.
 */
export function verifyAuthentic(
  envelope: Envelope,
  jwks: Parameters<typeof verifyResult>[1],
  organizationId: string,
  requestId: string,
  now = Date.now(),
): Verified {
  const payload = resultPayloadSchema.parse(verifyEnvelope(envelope, jwks));
  if (
    payload.organization_id !== organizationId ||
    payload.request_id !== requestId ||
    payload.run_id !== payload.latest_run_id
  )
    throw new Error('Result audience or run does not match');
  if (
    Date.parse(payload.issued_at) > now + 5000 ||
    Date.parse(payload.expires_at) <= now ||
    Date.parse(payload.deadline) <= now
  )
    throw new Error('Result is expired or not yet valid');
  return payload;
}

/** Throws when the signature, audience, freshness or a required check does not hold. */
export function verifyReport(
  envelope: Envelope,
  jwks: Parameters<typeof verifyResult>[1],
  organizationId: string,
  requestId: string,
) {
  return verifyResult(envelope, jwks, {
    organizationId,
    requestId,
    acceptUnexpiredWalletProof: true,
    requiredChecks,
  });
}

export type Admission = {
  /**
   * `withheld` is a final answer about this run. `error` (evidence unreadable) and
   * `not_evaluated` (receiver not configured) mean nothing was decided, so a retry may succeed.
   */
  status: 'eligible' | 'withheld' | 'not_evaluated' | 'error';
  message: string;
};

/** The decision for an authentic run whose required checks did not all pass. */
export const notQualified: Admission = {
  status: 'withheld',
  message: 'Ineligible. A required check failed or is no longer current.',
};

export async function evaluateAdmission(
  envelope: Envelope,
  v: Verified,
  recheck: () => unknown,
): Promise<Admission> {
  // What the report itself says comes first: an incomplete run is ineligible however the
  // receiver is configured, so that answer is final.
  if (!v.agent || v.state !== 'completed' || v.failed_steps.length)
    return { status: 'withheld', message: 'Ineligible. The report has incomplete checks.' };
  try {
    const status = await fetch(apiUrl() + '/v1/result-status', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        request_id: v.request_id,
        run_id: v.run_id,
        signature: envelope.signature,
      }),
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(9000),
    });
    if (!status.ok) throw Error('Issuer status unavailable');
    if (!z.object({ current: z.literal(true) }).safeParse(await status.json()).success)
      return {
        status: 'withheld',
        message: 'Admission withheld. The request no longer has a current, consented result.',
      };
    recheck(); // Recheck the signing window after the issuer request.
    return { status: 'eligible', message: 'Eligible for admission at the time of this check.' };
  } catch {
    return {
      status: 'error',
      message: 'Admission withheld. Current qualification could not be confirmed.',
    };
  }
}
