'use server';
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { checkOutcomeSchema, type PlatformJob } from '@onleash/shared';
import {
  connectionConfig,
  connectionCookie,
  cookieOptions,
  platformFetch,
  jobCookie,
  jobStartCookie,
} from './config';
const credentialSchema = z.object({
  connection_id: z.string().uuid(),
  access_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
const jobSchema = z.object({
  id: z.string().uuid(),
  connection_id: z.string().uuid(),
  agent_id: z.string().uuid(),
  repo: z.string(),
  state: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']),
  created_at: z.string(),
  updated_at: z.string(),
  result: checkOutcomeSchema.nullable(),
  error: z.string().nullable(),
});
type JobReply = { ok: true; job: PlatformJob } | { ok: false; error: string };

export async function startResearchJob(operation: string): Promise<JobReply> {
  if (!z.string().uuid().safeParse(operation).success)
    return { ok: false, error: 'Invalid operation. Refresh this page and retry.' };
  const pending = (await cookies()).get(jobStartCookie)?.value;
  return researchJob(
    '/jobs',
    pending && /^connect:[A-Za-z0-9_-]{43}$/.test(pending) ? pending : operation,
  );
}

export async function readResearchJob(id: string): Promise<JobReply> {
  if (!z.string().uuid().safeParse(id).success)
    return { ok: false, error: 'This research job could not be found.' };
  return researchJob(`/jobs/${id}/result`);
}

async function researchJob(path: string, operation?: string): Promise<JobReply> {
  const config = connectionConfig();
  if (
    !config ||
    config.action !== 'research:run' ||
    !/^github:[\w.-]+\/[\w.-]+$/.test(config.resource)
  )
    return { ok: false, error: 'This event is not configured for repository research.' };
  try {
    const credential = credentialSchema.parse(
      JSON.parse((await cookies()).get(connectionCookie)?.value ?? 'null'),
    );
    const response = await platformFetch(config, path, credential, operation);
    if (!response.ok)
      return {
        ok: false,
        error:
          response.status === 403
            ? 'Research access was denied. Check the connection, its expiry and remaining calls in onleash.'
            : response.status === 503
              ? 'The managed research service is not configured or is temporarily unavailable. Retry when it is ready.'
              : 'Research could not be confirmed. Reconnect your managed agent or contact the organizer.',
      };
    const job = jobSchema.parse(await response.json());
    if (job.connection_id !== credential.connection_id)
      return { ok: false, error: 'The job does not belong to this connection.' };
    if (operation) {
      const jar = await cookies();
      jar.set(jobCookie, job.id, cookieOptions);
      jar.set(jobStartCookie, '', { ...cookieOptions, maxAge: 0 });
    }
    return { ok: true, job };
  } catch {
    return { ok: false, error: 'Research is unavailable. Retry to check the same operation.' };
  }
}
export async function useEventResource() {
  const config = connectionConfig();
  if (!config) return { ok: false, error: 'The event integration is not configured.' };
  try {
    const credential = z
      .object({
        connection_id: z.string().uuid(),
        access_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      })
      .parse(JSON.parse((await cookies()).get(connectionCookie)?.value ?? 'null'));
    const response = await platformFetch(
      config,
      '/authorize',
      { ...credential, action: config.action, resource: config.resource },
      randomUUID(),
    );
    if (!response.ok)
      return {
        ok: false,
        error: 'Access could not be verified. Reconnect or contact the organizer.',
      };
    const decision = z
      .object({
        allowed: z.boolean(),
        reason: z.string(),
        replay: z.boolean(),
        decision_id: z.string().uuid(),
      })
      .parse(await response.json());
    if (!decision.allowed || decision.replay)
      return { ok: false, error: `Access denied: ${decision.reason.replaceAll('_', ' ')}.` };
    // This is the resource boundary: protected content is returned only after a fresh allow.
    return {
      ok: true,
      content: `Event resource ${config.resource}: your agent is authorized for ${config.action}. This is a local integration demonstration, not a qualification result.`,
      decision_id: decision.decision_id,
    };
  } catch {
    return { ok: false, error: 'Access is unavailable. No protected content was returned.' };
  }
}
export async function disconnectEvent() {
  const jar = await cookies(),
    config = connectionConfig();
  // Revoke the token in onleash too, so a copied cookie stops working. The connection itself stays;
  // the owner or organizer revokes that in onleash. Clear the cookie even if this fails.
  try {
    const { access_token } = z
      .object({ access_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
      .parse(JSON.parse(jar.get(connectionCookie)?.value ?? 'null'));
    if (config) await platformFetch(config, '/tokens/revoke', { access_token });
  } catch {
    // Malformed cookie or unreachable API: the token still expires within the hour.
  }
  jar.set(connectionCookie, '', { ...cookieOptions, maxAge: 0 });
  jar.set(jobCookie, '', { ...cookieOptions, maxAge: 0 });
  jar.set(jobStartCookie, '', { ...cookieOptions, maxAge: 0 });
}
