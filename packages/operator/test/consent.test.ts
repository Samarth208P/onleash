import { describe, expect, it } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
  checkRoster,
  consentOutcome,
  recheckConsent,
  recordConsent,
  statementDigest,
  verifyConsentSignature,
  type ConsentRecord,
  type ConsentStore,
} from '../src/index.js';

const account = privateKeyToAccount(generatePrivateKey());
const other = privateKeyToAccount(generatePrivateKey());
const statement = 'Leash onboarding consent v1\nRequest: test';
const now = new Date('2026-12-01T00:00:00Z');
const deadline = new Date('2026-12-02T00:00:00Z');

function memoryStore() {
  const records = new Map<string, ConsentRecord>();
  const store: ConsentStore = {
    save: async (record) => void records.set(record.requestId, record),
    get: async (id) => records.get(id) ?? null,
  };
  return { store, records };
}
async function signedRecord() {
  const { store, records } = memoryStore();
  const signature = await account.signMessage({ message: statement });
  const outcome = await recordConsent({
    requestId: 'r1',
    organizationId: 'o1',
    statement,
    signature,
    operator: account.address,
    deadline,
    store,
    now,
  });
  return { outcome, record: records.get('r1')!, signature };
}

describe('operator consent', () => {
  it('recovers the signer of the exact statement', async () => {
    const signature = await account.signMessage({ message: statement });
    expect(await verifyConsentSignature({ statement, signature })).toBe(account.address);
    expect(await verifyConsentSignature({ statement: `${statement}!`, signature })).not.toBe(
      account.address,
    );
  });

  it('rejects unreadable signatures', async () => {
    expect(await verifyConsentSignature({ statement, signature: '0x1234' })).toBeNull();
    expect(await verifyConsentSignature({ statement, signature: `0x${'00'.repeat(65)}` })).toBe(
      null,
    );
    expect(await verifyConsentSignature({ statement, signature: 'not hex' })).toBeNull();
  });

  it('stores verified consent until the request deadline', async () => {
    const { outcome, record } = await signedRecord();
    expect(outcome).toMatchObject({
      result: 'verified',
      method: 'eip191_operator_signature',
      expires_at: deadline.toISOString(),
      evidence: [
        { kind: 'operator', ref: account.address },
        { kind: 'statement_sha256', ref: statementDigest(statement) },
      ],
    });
    expect(record.operator).toBe(account.address);
  });

  it('fails without storing when the deadline passed or the signature is unreadable', async () => {
    const { store, records } = memoryStore();
    const signature = await account.signMessage({ message: statement });
    const base = {
      requestId: 'r1',
      organizationId: 'o1',
      statement,
      store,
      now,
      operator: account.address,
    };
    expect(await recordConsent({ ...base, signature, deadline: now })).toMatchObject({
      result: 'failed',
      detail: { reason: 'request_deadline_passed' },
    });
    expect(await recordConsent({ ...base, signature: '0x00', deadline })).toMatchObject({
      result: 'failed',
      detail: { reason: 'signature_unreadable' },
    });
    // A signature over another message recovers some other address: it must not count.
    const elsewhere = await account.signMessage({ message: 'something else' });
    expect(await recordConsent({ ...base, signature: elsewhere, deadline })).toMatchObject({
      result: 'failed',
      detail: { reason: 'signer_mismatch' },
    });
    expect(
      await recordConsent({ ...base, operator: other.address, signature, deadline }),
    ).toMatchObject({ result: 'failed', detail: { reason: 'signer_mismatch' } });
    expect(await recordConsent({ ...base, operator: 'nope', signature, deadline })).toMatchObject({
      result: 'failed',
      detail: { reason: 'operator_invalid' },
    });
    expect(records.size).toBe(0);
  });

  it('fails for missing, revoked and expired records', async () => {
    const { record } = await signedRecord();
    expect(consentOutcome(null, now).detail).toEqual({ reason: 'consent_missing' });
    expect(consentOutcome({ ...record, revokedAt: now }, now).detail).toEqual({
      reason: 'consent_revoked',
    });
    expect(
      consentOutcome({ ...record, revokedAt: new Date(now.getTime() + 5000) }, now).detail,
    ).toEqual({ reason: 'consent_revoked' });
    expect(consentOutcome(record, deadline).detail).toEqual({ reason: 'consent_expired' });
  });

  it('re-verifies against the current statement and stored signer', async () => {
    const { record } = await signedRecord();
    expect((await recheckConsent(record, statement, now)).result).toBe('verified');
    expect((await recheckConsent(record, `${statement} changed`, now)).detail).toEqual({
      reason: 'statement_changed',
    });
    expect(
      (await recheckConsent({ ...record, operator: other.address }, statement, now)).detail,
    ).toEqual({ reason: 'signer_mismatch' });
  });
});

describe('roster', () => {
  it('matches addresses case-insensitively', () => {
    const roster = [account.address.toLowerCase(), 'not an address'];
    expect(checkRoster(roster, account.address, now)).toMatchObject({
      result: 'verified',
      evidence: [
        { kind: 'operator', ref: account.address },
        { kind: 'roster_sha256', ref: expect.stringMatching(/^[a-f0-9]{64}$/) },
      ],
    });
    expect(checkRoster(roster, other.address, now).result).toBe('failed');
    expect(checkRoster(roster, 'bad', now).detail).toEqual({ reason: 'operator_invalid' });
  });
});
