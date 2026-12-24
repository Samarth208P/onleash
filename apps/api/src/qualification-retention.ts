import type { TransactionSql } from 'postgres';
import type { Database } from './database.js';
import { retentionOptions, type RetentionOptions } from './retention-options.js';

// A request that never ran still contains a repository, roster and callback.
// Keep the idempotency record after removing the original submission.
export async function requestContentRetention(
  sql: Database,
  organization: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
  return sql.begin(async (tx) => {
    const rows = await tx<{ id: string }[]>`SELECT r.id FROM agent_requests r
      WHERE r.organization_id=${organization} AND (r.input IS NOT NULL OR r.idempotency_key IS NOT NULL)
        AND r.state<>'provisioning'
        AND greatest(r.deadline,r.setup_expires_at)<=now()-interval '336 hours'
        AND NOT EXISTS (SELECT FROM check_runs c WHERE c.request_id=r.id
          AND (c.state NOT IN ('completed','failed') OR c.completed_at IS NULL
            OR c.completed_at>now()-interval '336 hours' OR c.result IS NOT NULL))
        AND NOT EXISTS (SELECT FROM outbox b WHERE b.request_id=r.id
          AND (b.state<>'delivered' OR b.content_expired_at IS NULL))
        AND NOT EXISTS (SELECT FROM consent_records c WHERE c.request_id=r.id)
        AND NOT EXISTS (SELECT FROM steps s WHERE s.request_id=r.id
          AND (s.name LIKE 'approval:%' OR s.name LIKE 'approved-observation:%'))
      ORDER BY r.deadline,r.id LIMIT ${batch} ${apply ? tx`FOR UPDATE OF r SKIP LOCKED` : tx``}`;
    if (apply && rows.length)
      await tx`UPDATE agent_requests SET input=NULL,idempotency_key=NULL WHERE organization_id=${organization}
        AND id IN ${tx(rows.map((row) => row.id))}`;
    return { applied: apply, requests: rows.length };
  });
}

// Expired requests can no longer be refreshed. Keep the non-null run marker
// unique without retaining a caller-provided value or changing initial runs.
export async function refreshKeyRetention(
  sql: Database,
  organization: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
  return sql.begin(async (tx) => {
    const rows = await tx<{ id: string }[]>`SELECT c.id FROM check_runs c
      JOIN agent_requests r ON r.id=c.request_id
      WHERE r.organization_id=${organization} AND r.input IS NULL
        AND c.state IN ('completed','failed') AND c.result IS NULL
        AND c.completed_at<=now()-interval '336 hours'
        AND (c.idempotency_key LIKE 'refresh:%' OR c.idempotency_key LIKE 'refresh-digest:%')
      ORDER BY c.completed_at,c.id LIMIT ${batch} ${apply ? tx`FOR UPDATE OF c SKIP LOCKED` : tx``}`;
    if (apply && rows.length)
      await tx`UPDATE check_runs SET idempotency_key='expired:'||id::text
        WHERE id IN ${tx(rows.map((row) => row.id))}`;
    return { applied: apply, runs: rows.length };
  });
}

function settledHistory(tx: TransactionSql) {
  return tx`
        AND NOT EXISTS (SELECT FROM check_runs q WHERE q.request_id=r.id
          AND (q.state NOT IN ('completed','failed') OR q.completed_at IS NULL
            OR q.completed_at>now()-interval '720 hours'))
        AND NOT EXISTS (SELECT FROM outbox b WHERE b.request_id=r.id
          AND (b.state<>'delivered' OR b.content_expired_at IS NULL
            OR b.delivered_at IS NULL OR b.delivered_at>now()-interval '720 hours'))`;
}

// An empty outcome would expose a previous success or look like a pending check.
// Replace it with a non-authorizing marker using the original run completion time.
export async function finalReportRetention(
  sql: Database,
  organization: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
  return sql.begin(async (tx) => {
    const marker = tx`jsonb_build_object('result','unavailable','method','retention_expired',
      'observed_at',to_char(c.completed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))`;
    const rows = await tx<{ id: string }[]>`
      SELECT c.id FROM agent_requests r JOIN check_runs c ON c.request_id=r.id
      JOIN check_runs latest ON latest.request_id=r.id AND latest.id=r.latest_run_id
      WHERE r.organization_id=${organization} AND r.state='completed' AND latest.state='completed'
        AND greatest(r.deadline,r.setup_expires_at)<=now()-interval '720 hours'
        ${settledHistory(tx)}
        AND NOT EXISTS (SELECT FROM consent_records consent WHERE consent.request_id=r.id)
        AND NOT EXISTS (SELECT FROM steps s WHERE s.request_id=r.id
          AND (s.name LIKE 'approval:%' OR s.name LIKE 'approved-observation:%'))
        AND (c.result IS NOT NULL
          OR EXISTS (SELECT FROM check_outcomes o WHERE o.run_id=c.id AND o.outcome<>${marker})
          OR (c.id=r.latest_run_id AND EXISTS (SELECT FROM participant_checks p WHERE p.request_id=r.id)))
      ORDER BY c.completed_at,c.id LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF r,c SKIP LOCKED` : tx``}`;
    if (apply && rows.length) {
      const ids = rows.map((row) => row.id);
      await tx`UPDATE check_outcomes o SET outcome=${marker}
        FROM check_runs c WHERE o.run_id=c.id AND c.id IN ${tx(ids)} AND o.outcome<>${marker}`;
      await tx`DELETE FROM participant_checks p USING agent_requests r
        WHERE r.id=p.request_id AND r.latest_run_id IN ${tx(ids)}`;
      await tx`UPDATE check_runs SET result=NULL WHERE id IN ${tx(ids)} AND result IS NOT NULL`;
    }
    return { applied: apply, runs: rows.length };
  });
}

// Both cleanup passes require the same closed request and delivery history.
function settledConsent(tx: TransactionSql, organization: string) {
  return tx`
      JOIN agent_requests r ON r.id=c.request_id AND r.organization_id=c.organization_id
      WHERE c.organization_id=${organization} AND c.revoked_at IS NULL
        AND r.state<>'provisioning'
        AND greatest(c.expires_at,r.deadline,r.setup_expires_at)<=now()-interval '720 hours'
        ${settledHistory(tx)}`;
}

export async function approvalHistoryRetention(
  sql: Database,
  organization: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
  return sql.begin(async (tx) => {
    const rows = await tx<{ request_id: string; name: string }[]>`
      SELECT s.request_id,s.name FROM consent_records c JOIN steps s ON s.request_id=c.request_id
      ${settledConsent(tx, organization)}
        AND s.name IN ('approved-observation:publication','approved-observation:account_policy')
        AND s.completed_at<=now()-interval '720 hours'
        AND NOT EXISTS (SELECT FROM steps setup WHERE setup.request_id=s.request_id
          AND setup.name LIKE 'approval:%')
        AND s.data#>>'{challenge,requestId}'=r.id::text
        AND s.data#>>'{challenge,organizationId}'=r.organization_id::text
        AND s.data#>>'{challenge,purpose}'=split_part(s.name,':',2)
        AND lower(s.data#>>'{challenge,operator}')=lower(c.operator)
        AND jsonb_typeof(s.data->'signature')='string' AND s.data->>'signature'<>''
        AND jsonb_typeof(s.data->'acceptedAt')='number'
        AND jsonb_typeof(s.data#>'{challenge,issuedAt}')='number'
        AND jsonb_typeof(s.data#>'{challenge,expiresAt}')='number'
        AND s.data#>'{challenge,issuedAt}'<=s.data->'acceptedAt'
        AND s.data->'acceptedAt'<s.data#>'{challenge,expiresAt}'
        AND s.data#>'{challenge,expiresAt}'<=to_jsonb(extract(epoch FROM now()-interval '720 hours'))
      ORDER BY s.completed_at,s.request_id,s.name LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF r,c,s SKIP LOCKED` : tx``}`;
    if (apply && rows.length)
      await tx`DELETE FROM steps WHERE (request_id,name) IN (
        SELECT request_id,name FROM jsonb_to_recordset(${tx.json(rows)}) AS selected(request_id uuid,name text)
      )`;
    return { applied: apply, steps: rows.length };
  });
}

// Withdrawals suppress future attempts. Approval evidence may still need its signer.
export async function consentRetention(
  sql: Database,
  organization: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
  return sql.begin(async (tx) => {
    const rows = await tx<{ request_id: string }[]>`
      SELECT c.request_id FROM consent_records c
      ${settledConsent(tx, organization)}
        AND NOT EXISTS (SELECT FROM steps s WHERE s.request_id=c.request_id
          AND (s.name LIKE 'approval:%' OR s.name LIKE 'approved-observation:%'))
      ORDER BY c.expires_at,c.request_id LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF r,c SKIP LOCKED` : tx``}`;
    if (apply && rows.length)
      await tx`DELETE FROM consent_records WHERE revoked_at IS NULL
        AND request_id IN ${tx(rows.map((row) => row.request_id))}`;
    return { applied: apply, consents: rows.length };
  });
}

// Provisioning and approval data have separate evidence requirements.
export async function qualificationRetention(
  sql: Database,
  organization: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
  return sql.begin(async (tx) => {
    const candidates = await tx<{ request_id: string; name: string }[]>`
      SELECT s.request_id,s.name FROM steps s
      JOIN agent_requests r ON r.id=s.request_id
      JOIN agents a ON a.request_id=r.id
      JOIN check_runs c ON c.id=r.latest_run_id AND c.request_id=r.id
      WHERE r.organization_id=${organization} AND r.state='completed' AND c.state='completed'
        AND c.completed_at<=now()-interval '336 hours'
        AND s.completed_at<=now()-interval '336 hours'
        AND (s.name IN ('provision','challenge:wallet','challenge:agent') OR s.name LIKE 'wallet:%')
        AND NOT EXISTS (SELECT 1 FROM check_runs q WHERE q.request_id=r.id AND q.state IN ('queued','running'))
      ORDER BY c.completed_at,s.request_id,s.name LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF r,s SKIP LOCKED` : tx``}`;
    if (apply && candidates.length)
      await tx`DELETE FROM steps WHERE (request_id,name) IN (
        SELECT request_id,name FROM jsonb_to_recordset(${tx.json(candidates)}) AS selected(request_id uuid,name text)
      )`;
    return { applied: apply, steps: candidates.length };
  });
}

export async function approvalSetupRetention(
  sql: Database,
  organization: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
  return sql.begin(async (tx) => {
    // A signed setup entry is disposable only when its exact accepted
    // observation remains available for reconciliation.
    const candidates = await tx<{ request_id: string; name: string }[]>`
      SELECT s.request_id,s.name FROM steps s
      JOIN agent_requests r ON r.id=s.request_id
      WHERE r.organization_id=${organization}
        AND s.name IN ('approval:publication','approval:account_policy')
        AND greatest(s.completed_at,r.setup_expires_at)<=now()-interval '336 hours'
        AND s.data#>>'{challenge,requestId}'=r.id::text
        AND s.data#>>'{challenge,organizationId}'=r.organization_id::text
        AND s.data#>>'{challenge,purpose}'=split_part(s.name,':',2)
        AND jsonb_typeof(s.data#>'{challenge,expiresAt}')='number'
        AND s.data#>'{challenge,expiresAt}'<=to_jsonb(extract(epoch FROM now()-interval '336 hours'))
        AND (s.data-'challenge'='{}'::jsonb OR EXISTS (
          SELECT FROM steps evidence WHERE evidence.request_id=s.request_id
            AND evidence.name='approved-observation:'||split_part(s.name,':',2)
            AND evidence.data=s.data))
      ORDER BY s.completed_at,s.request_id,s.name LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF r,s SKIP LOCKED` : tx``}`;
    if (apply && candidates.length)
      await tx`DELETE FROM steps WHERE (request_id,name) IN (
        SELECT request_id,name FROM jsonb_to_recordset(${tx.json(candidates)}) AS selected(request_id uuid,name text)
      )`;
    return { applied: apply, steps: candidates.length };
  });
}
