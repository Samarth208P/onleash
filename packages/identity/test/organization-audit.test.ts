import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  draftOrganizationAudit,
  rehearseOrganizationAnchor,
  verifyOrganizationAudit,
  type OrganizationManifest,
} from '../src/organization-audit.js';
it('limits the Sepolia rehearsal to one organization and one randomized commitment', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const organization = randomUUID(),
    representative = randomUUID(),
    subject = randomUUID();
  const input: OrganizationManifest = {
    version: 'onleash/organization-audit/synthetic/v1',
    chain: 11155111,
    organization,
    representative,
    batch: randomUUID(),
    events: [1, 2].map(() => ({
      id: randomUUID(),
      organization,
      control: 'access_revoked',
      at: new Date().toISOString(),
      affected: [subject],
    })),
  };
  const batch = draftOrganizationAudit(input, privateKey);
  expect(draftOrganizationAudit(input, privateKey).root).not.toBe(batch.root);
  const consent = new Set<string>([subject, representative]);
  const encode = () =>
    rehearseOrganizationAnchor(
      batch,
      publicKey,
      (s, r) => r === batch.root && consent.has(s),
      batch.root,
    );
  expect(encode().slice(10)).toBe(batch.root.slice(2));
  consent.delete(subject);
  expect(encode).toThrow(/withdrawn/);
  expect(() =>
    draftOrganizationAudit({ ...input, events: input.events.slice(1) }, privateKey),
  ).toThrow();
  expect(() =>
    draftOrganizationAudit({ ...input, organization: randomUUID() }, privateKey),
  ).toThrow();
  batch.data.events[0]!.control = 'workspace_paused';
  expect(verifyOrganizationAudit(batch, publicKey, batch.root)).toBe(false);
});
