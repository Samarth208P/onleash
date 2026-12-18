import { createHash } from 'node:crypto';
import { getAddress, isAddress, recoverMessageAddress, type Address, type Hex } from 'viem';
import type { CheckOutcome } from '@leash/shared';

export const consentMethod = 'eip191_operator_signature';
export const rosterMethod = 'organization_roster';

/** A verified, request-bound operator consent. The statement itself is rebuilt from the request. */
export interface ConsentRecord {
  requestId: string;
  organizationId: string;
  operator: Address;
  statementSha256: string;
  signature: Hex;
  verifiedAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}
/** Implemented by the API over its own database. */
export interface ConsentStore {
  save(record: ConsentRecord): Promise<void>;
  get(requestId: string): Promise<ConsentRecord | null>;
}

export const statementDigest = (statement: string) =>
  createHash('sha256').update(statement, 'utf8').digest('hex');

// 65-byte (r, s, v) or 64-byte compact (EIP-2098) signatures only.
const signaturePattern = /^0x(?:[0-9a-fA-F]{130}|[0-9a-fA-F]{128})$/;

/** Recovers the EIP-191 personal_sign signer, or null when the signature cannot be read. */
export async function verifyConsentSignature(input: {
  statement: string;
  signature: string;
}): Promise<Address | null> {
  if (!input.statement || !signaturePattern.test(input.signature)) return null;
  try {
    return getAddress(
      await recoverMessageAddress({ message: input.statement, signature: input.signature as Hex }),
    );
  } catch {
    return null;
  }
}

function failed(reason: string, observedAt: Date, method = consentMethod): CheckOutcome {
  return { result: 'failed', method, observed_at: observedAt.toISOString(), detail: { reason } };
}

/** The current outcome for a stored consent record. Revoked or past-deadline consent fails. */
export function consentOutcome(record: ConsentRecord | null, now = new Date()): CheckOutcome {
  if (!record) return failed('consent_missing', now);
  // Revocation is immediate. The database clock can lead the API clock.
  if (record.revokedAt !== null) return failed('consent_revoked', now);
  if (record.expiresAt <= now) return failed('consent_expired', now);
  return {
    result: 'verified',
    method: consentMethod,
    observed_at: now.toISOString(),
    expires_at: record.expiresAt.toISOString(),
    evidence: [
      { kind: 'operator', ref: record.operator },
      { kind: 'statement_sha256', ref: record.statementSha256 },
    ],
  };
}

/**
 * Verifies that the declared operator signed the statement and stores the consent until the
 * request deadline. Without the declared operator any signature would recover *some* address.
 */
export async function recordConsent(input: {
  requestId: string;
  organizationId: string;
  statement: string;
  signature: string;
  operator: string;
  deadline: Date;
  store: ConsentStore;
  now?: Date;
}): Promise<CheckOutcome> {
  const now = input.now ?? new Date();
  if (input.deadline <= now) return failed('request_deadline_passed', now);
  if (!isAddress(input.operator)) return failed('operator_invalid', now);
  const operator = await verifyConsentSignature(input);
  if (!operator) return failed('signature_unreadable', now);
  if (operator !== getAddress(input.operator)) return failed('signer_mismatch', now);
  const record: ConsentRecord = {
    requestId: input.requestId,
    organizationId: input.organizationId,
    operator,
    statementSha256: statementDigest(input.statement),
    signature: input.signature as Hex,
    verifiedAt: now,
    expiresAt: input.deadline,
    revokedAt: null,
  };
  await input.store.save(record);
  return consentOutcome(record, now);
}

/** Re-checks stored consent against the statement rebuilt from the current request. */
export async function recheckConsent(
  record: ConsentRecord | null,
  statement: string,
  now = new Date(),
): Promise<CheckOutcome> {
  if (!record) return failed('consent_missing', now);
  if (statementDigest(statement) !== record.statementSha256)
    return failed('statement_changed', now);
  const signer = await verifyConsentSignature({ statement, signature: record.signature });
  if (!signer || signer !== getAddress(record.operator)) return failed('signer_mismatch', now);
  return consentOutcome(record, now);
}

/**
 * Pure team-membership check against an organization-supplied roster of operator addresses.
 * The API supplies an immutable request roster and a freshly verified consenting operator.
 */
export function checkRoster(
  roster: readonly string[],
  operator: string,
  now = new Date(),
): CheckOutcome {
  if (!isAddress(operator)) return failed('operator_invalid', now, rosterMethod);
  const member = getAddress(operator);
  const members = roster
    .filter((entry) => isAddress(entry))
    .map((entry) => getAddress(entry).toLowerCase())
    .sort();
  const evidence = [
    { kind: 'operator', ref: member },
    {
      kind: 'roster_sha256',
      ref: createHash('sha256').update(JSON.stringify(members)).digest('hex'),
    },
  ];
  if (!members.includes(member.toLowerCase()))
    return { ...failed('not_on_roster', now, rosterMethod), evidence };
  return {
    result: 'verified',
    method: rosterMethod,
    observed_at: now.toISOString(),
    evidence,
  };
}
