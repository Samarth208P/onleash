import type { TransactionSql } from 'postgres';
import {
  newApproval,
  verifyApproval,
  type ApprovalChallenge,
  type ApprovalScope,
} from '@leash/identity';
import { jsonValue, type Database } from '../database.js';
import { ApiError } from '../errors.js';

type Stored = { challenge: ApprovalChallenge; signature?: string; acceptedAt?: number };
const denied = () =>
  new ApiError(409, 'approval_unavailable', 'Approval is unavailable or no longer current');

// The caller supplies the server-derived intent and authenticated scope, never the participant's proposed digest.
async function eligible(tx: TransactionSql, scope: ApprovalScope) {
  const [r] = await tx<{ deadline: Date }[]>`SELECT least(r.deadline,r.setup_expires_at) AS deadline
     FROM agent_requests r JOIN organizations o ON o.id=r.organization_id
     JOIN participant_checks c ON c.request_id=r.id AND c.name='operator_consent'
     JOIN consent_records consent ON consent.request_id=r.id AND consent.organization_id=o.id
     WHERE consent.revoked_at IS NULL AND consent.expires_at>clock_timestamp()
       AND lower(consent.operator)=${scope.operator.toLowerCase()}
       AND r.id=${scope.requestId} AND o.id=${scope.organizationId} AND NOT o.disabled AND NOT workspace_suspended(o.id)
       AND r.input->'checks' ? ${scope.purpose === 'publication' ? 'ens_binding' : 'account_policy'}
       AND COALESCE(c.outcome->'detail'->>'mock','false') <> 'true'
       AND r.deadline>clock_timestamp() AND r.setup_expires_at>clock_timestamp()
       AND c.outcome->>'result'='verified' AND (c.outcome->>'expires_at' IS NULL OR (c.outcome->>'expires_at')::timestamptz>clock_timestamp())
       AND EXISTS (SELECT 1 FROM jsonb_array_elements(c.outcome->'evidence') e
         WHERE (e->>'kind') IN ('operator_address','operator') AND lower(e->>'ref')=${scope.operator.toLowerCase()})
     FOR UPDATE OF r,consent`;
  if (!r) throw denied();
  return Math.floor(r.deadline.getTime() / 1000);
}
function matches(c: ApprovalChallenge, s: ApprovalScope) {
  return (
    c.requestId === s.requestId &&
    c.organizationId === s.organizationId &&
    c.purpose === s.purpose &&
    c.audience === s.audience &&
    c.operator.toLowerCase() === s.operator.toLowerCase() &&
    c.intentDigest.toLowerCase() === s.intentDigest.toLowerCase()
  );
}
async function stored(tx: TransactionSql, scope: ApprovalScope) {
  const [row] = await tx<
    { data: Stored }[]
  >`SELECT data FROM steps WHERE request_id=${scope.requestId} AND name=${'approval:' + scope.purpose}`;
  return row?.data;
}
export async function issueApproval(sql: Database, scope: ApprovalScope) {
  return sql.begin(async (tx) => {
    const deadline = await eligible(tx, scope);
    const previous = await stored(tx, scope);
    const now = Math.floor(Date.now() / 1000);
    if (previous && matches(previous.challenge, scope) && previous.challenge.expiresAt > now)
      return previous.challenge;
    const challenge = newApproval(scope, deadline, now);
    await tx`INSERT INTO steps(request_id,name,data) VALUES (${scope.requestId},${'approval:' + scope.purpose},${tx.json(jsonValue({ challenge }))}) ON CONFLICT(request_id,name) DO UPDATE SET data=excluded.data, completed_at=now()`;
    return challenge;
  });
}
export async function acceptApproval(sql: Database, scope: ApprovalScope, signature: string) {
  return sql.begin(async (tx) => {
    await eligible(tx, scope);
    const entry = await stored(tx, scope);
    if (
      !entry ||
      entry.signature ||
      !matches(entry.challenge, scope) ||
      !(await verifyApproval(entry.challenge, signature))
    )
      throw denied();
    // Retain a separate historical signature for read-only observations after the signing window closes.
    const accepted = { ...entry, signature, acceptedAt: Math.floor(Date.now() / 1000) };
    if (accepted.acceptedAt >= entry.challenge.expiresAt) throw denied();
    await tx`INSERT INTO steps(request_id,name,data) VALUES (${scope.requestId},${'approved-observation:' + scope.purpose},${tx.json(jsonValue(accepted))}) ON CONFLICT(request_id,name) DO UPDATE SET data=excluded.data, completed_at=now()`;
    await tx`UPDATE steps SET data=${tx.json(jsonValue(accepted))},completed_at=now() WHERE request_id=${scope.requestId} AND name=${'approval:' + scope.purpose}`;
  });
}
// Inspect the stored signature again against the intended operation. This never submits a transaction.
export async function requireApproval(sql: Database, scope: ApprovalScope) {
  return sql.begin(async (tx) => {
    await eligible(tx, scope);
    const entry = await stored(tx, scope);
    if (
      !entry?.signature ||
      !matches(entry.challenge, scope) ||
      !(await verifyApproval(entry.challenge, entry.signature))
    )
      throw denied();
    return entry.challenge.intentDigest;
  });
}

/** Historical evidence only. Never authorize a signature or transaction with this check. */
export async function approvedForObservation(sql: Database, scope: ApprovalScope) {
  const [row] = await sql<
    { data: Stored }[]
  >`SELECT s.data FROM steps s JOIN consent_records c ON c.request_id=s.request_id
    WHERE s.request_id=${scope.requestId} AND s.name=${'approved-observation:' + scope.purpose}
    AND c.organization_id=${scope.organizationId} AND lower(c.operator)=${scope.operator.toLowerCase()}
    AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp()`;
  const entry = row?.data;
  return (
    !!entry?.signature &&
    typeof entry.acceptedAt === 'number' &&
    matches(entry.challenge, scope) &&
    verifyApproval(entry.challenge, entry.signature, entry.acceptedAt)
  );
}
