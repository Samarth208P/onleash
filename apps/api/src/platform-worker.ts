import { reserveExecution } from './plan.js';
import { randomUUID } from 'node:crypto';
import { qualifiedDigest, type CheckOutcome } from '@leash/shared';
import { bounded } from './adapters.js';
import { jsonValue, type Database } from './database.js';
import { researchGrant, researchGrantActive, researchTokenActive } from './platform-workflows.js';
import type { PlatformRuntime, ResearchJobContext } from './services/platform-runtime.js';
import { validateOutcome } from './outcomes.js';

interface JobRow extends ResearchJobContext {
  connection_id: string;
  token_hash: string;
  lease_token: string;
  attempts: number;
}
/** Read-only work is at-least-once. A lease fences stale workers; one reservation covers retries. */
export async function runPlatformJobOnce(
  sql: Database,
  runtime?: PlatformRuntime,
  scheduleRetry?: (delayMs: number) => void,
) {
  const job = await sql.begin(async (tx) => {
    const [row] = await tx<JobRow[]>`SELECT * FROM platform_jobs
      WHERE ((state='queued' AND available_at<=now()) OR (state='running' AND lease_until<now())) AND NOT workspace_suspended(organization_id)
      ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`;
    if (!row) return null;
    const grant = await researchGrant(tx, row.connection_id, row.organization_id);
    const active =
      researchGrantActive(grant) &&
      row.expires_at > new Date() &&
      (await researchTokenActive(tx, row.connection_id, row.token_hash));
    if (!active || row.attempts >= 3 || !runtime) {
      await tx`UPDATE platform_jobs SET state=${!active ? 'cancelled' : 'failed'},error=${!active ? 'authorization_expired' : !runtime ? 'runtime_unavailable' : 'attempt_limit'},result=NULL,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=${row.id}`;
      return null;
    }
    if (!(await reserveExecution(tx, row.organization_id, row.id, 'research'))) {
      await tx`UPDATE platform_jobs SET state='cancelled',error='daily_limit',result=NULL,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=${row.id}`;
      return null;
    }
    const lease = randomUUID();
    await tx`UPDATE platform_jobs SET state='running',attempts=attempts+1,lease_token=${lease},lease_until=now()+interval '60 seconds',updated_at=now() WHERE id=${row.id}`;
    return {
      ...row,
      runtime_id: grant!.runtime_id,
      endpoint: grant!.endpoint,
      public_key: grant!.public_key,
      lease_token: lease,
      attempts: row.attempts + 1,
    };
  });
  if (!job || !runtime) return false;
  let outcome: CheckOutcome | undefined;
  try {
    const candidate = validateOutcome(
      'sample_task',
      await bounded((signal) => runtime.execute(job, signal), 20000),
    );
    if (candidate.result === 'passed') {
      qualifiedDigest(candidate);
      if (candidate.method !== 'repo_summary_readback')
        throw new Error('Unexpected research method');
    }
    outcome = candidate;
  } catch {
    /* Provider details and credentials never enter the job record. */
  }
  const retryDelay = 10_000;
  const retryScheduled = await sql.begin(async (tx) => {
    const [current] =
      await tx`SELECT id FROM platform_jobs WHERE id=${job.id} AND state='running' AND lease_token=${job.lease_token} AND lease_until>now() FOR UPDATE`;
    if (!current) return;
    const grant = await researchGrant(tx, job.connection_id, job.organization_id);
    if (
      !researchGrantActive(grant) ||
      job.expires_at <= new Date() ||
      !(await researchTokenActive(tx, job.connection_id, job.token_hash))
    ) {
      await tx`UPDATE platform_jobs SET state='cancelled',error='authorization_expired',result=NULL,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=${job.id}`;
      return;
    }
    const retry = (!outcome || outcome.result === 'unavailable') && job.attempts < 3;
    const state = retry ? 'queued' : outcome?.result === 'passed' ? 'succeeded' : 'failed';
    await tx`UPDATE platform_jobs SET state=${state}, result=${outcome && !retry ? tx.json(jsonValue(outcome)) : null},
      error=${state === 'succeeded' ? null : retry ? 'retry_pending' : 'research_unavailable'},
      available_at=now()+${retryDelay} * interval '1 millisecond', lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=${job.id}`;
    return retry;
  });
  if (retryScheduled) scheduleRetry?.(retryDelay);
  return true;
}
