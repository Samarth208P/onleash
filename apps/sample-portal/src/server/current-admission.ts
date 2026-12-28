import { z } from 'zod';
import { evaluateAdmission, verifyReport, type Admission } from './admission';
import { apiUrl, envelopeSchema, trustedKeys } from './trust';

const withheld = (message: string): Admission => ({ status: 'withheld', message });

/** A recorded webhook unlock is history. Revalidate its exact run before showing access. */
export async function currentAdmission(
  requestId: string,
  recordedRunId: string,
): Promise<Admission> {
  const organizationId = process.env.LEASH_ORGANIZATION_ID;
  const key = process.env.LEASH_ORGANIZATION_KEY;
  if (
    !z.string().uuid().safeParse(requestId).success ||
    !z.string().uuid().safeParse(recordedRunId).success
  )
    return withheld('This link does not identify a verified qualification run.');
  if (!organizationId || !z.string().uuid().safeParse(organizationId).success || !key)
    return {
      status: 'not_evaluated',
      message: 'The receiver needs its organization credentials to recheck current qualification.',
    };

  try {
    const response = await fetch(new URL(`/v1/agent-requests/${requestId}`, apiUrl()), {
      headers: { authorization: `Bearer ${key}` },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(9000),
    });
    if (!response.ok || !response.body) throw Error('Current report unavailable');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 1_000_000) throw Error('Current report too large');
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
    const view = z
      .object({
        state: z.string(),
        latest_run_id: z.string().uuid().nullable(),
        signed_result: envelopeSchema.nullable(),
      })
      .parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    if (view.state !== 'completed' || view.latest_run_id !== recordedRunId || !view.signed_result)
      return withheld('Qualification changed. Wait for the latest verified webhook result.');

    const envelope = view.signed_result;
    const keys = await trustedKeys();
    const recheck = () => verifyReport(envelope, keys, organizationId, requestId);
    const verified = recheck();
    if (verified.run_id !== recordedRunId)
      return withheld('The current signed report does not match the recorded admission.');
    return await evaluateAdmission(envelope, verified, recheck);
  } catch {
    return {
      status: 'error',
      message:
        'Current qualification could not be confirmed. Refresh the checks in onleash and try again.',
    };
  }
}
