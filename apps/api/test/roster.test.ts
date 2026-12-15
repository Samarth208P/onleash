import { describe, expect, it } from 'vitest';
import { createRequestSchema } from '@onleash/shared';
import { checkRoster, recordConsent, type ConsentRecord } from '@onleash/operator';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createAdapters } from '../src/integrations.js';
import { consentStatement } from '../src/app.js';
import { sha256, type RequestRow } from '../src/database.js';
import type { ParticipantStore } from '../src/participant-store.js';

describe('immutable organization roster', () => {
  const a = privateKeyToAccount(generatePrivateKey());
  const b = privateKeyToAccount(generatePrivateKey());
  const base = {
    reference: 'Roster check',
    action: 'provision',
    checks: ['operator_consent', 'team_membership'],
    resource_scope: { repo: 'owner/repo', permissions: ['contents:read'] },
    deadline: new Date(Date.now() + 3600000).toISOString(),
  };
  it('requires the check and roster together, bounds the list and rejects case-insensitive duplicates', () => {
    for (const input of [
      base,
      { ...base, roster: { members: [] } },
      { ...base, roster: { members: [a.address, a.address.toLowerCase()] } },
      { ...base, roster: { members: ['invalid'] } },
      { ...base, roster: { members: Array(501).fill(a.address) } },
      { ...base, checks: ['operator_consent'], roster: { members: [a.address] } },
    ])
      expect(createRequestSchema.safeParse(input).success).toBe(false);
    const input = createRequestSchema.parse({
      ...base,
      roster: { members: [b.address, a.address] },
    });
    expect(input.roster?.members).toEqual(
      [a.address.toLowerCase(), b.address.toLowerCase()].sort(),
    );
    expect(
      createRequestSchema.parse({ ...base, checks: ['operator_consent'] }).roster,
    ).toBeUndefined();
  });
  it('uses a stable digest without exposing the list, for both passing and failing membership', () => {
    const first = checkRoster([a.address, b.address], a.address);
    expect(first.result).toBe('verified');
    expect(first.evidence?.[1]).toEqual(
      checkRoster([b.address.toLowerCase(), a.address], a.address).evidence?.[1],
    );
    expect(JSON.stringify(first)).not.toContain(b.address);
    const absent = checkRoster([b.address], a.address);
    expect(absent.result).toBe('failed');
    expect(absent.detail?.reason).toBe('not_on_roster');
    expect(absent.evidence?.[1]?.kind).toBe('roster_sha256');
  });
  it('requires current request-bound consent and rechecks revocation and organization isolation', async () => {
    const input = createRequestSchema.parse({ ...base, roster: { members: [a.address] } });
    const row = {
      id: crypto.randomUUID(),
      organization_id: crypto.randomUUID(),
      input,
      input_hash: sha256(JSON.stringify(input)),
      deadline: new Date(input.deadline),
    } as RequestRow;
    let consent: ConsentRecord | null = null;
    const store: ParticipantStore = {
      getRequest: async () => row,
      consent: {
        get: async () => consent,
        save: async (r) => {
          consent = r;
        },
      },
      consumeNonce: async () => false,
      saveInstallation: async () => {},
      getInstallation: async () => null,
    };
    const adapter = createAdapters({}, { store });
    const context = {
      requestId: row.id,
      organizationId: row.organization_id,
      input,
      operationId: 'roster',
      signal: AbortSignal.timeout(10000),
      name: 'team_membership' as const,
      agent: null,
    };
    expect((await adapter.check!(context)).result).toBe('unavailable');
    const statement = consentStatement(row);
    await recordConsent({
      requestId: row.id,
      organizationId: row.organization_id,
      statement,
      signature: await a.signMessage({ message: statement }),
      operator: a.address,
      deadline: row.deadline,
      store: store.consent,
    });
    expect((await adapter.check!(context)).result).toBe('verified');
    expect((await adapter.check!({ ...context, organizationId: crypto.randomUUID() })).result).toBe(
      'unavailable',
    );
    const record = (await store.consent.get(row.id))!;
    await store.consent.save({ ...record, revokedAt: new Date() });
    expect((await adapter.check!(context)).result).toBe('unavailable');
    const changed = { ...input, roster: { members: [b.address] } };
    expect(
      consentStatement({ ...row, input: changed, input_hash: sha256(JSON.stringify(changed)) }),
    ).not.toBe(statement);
  });
});
