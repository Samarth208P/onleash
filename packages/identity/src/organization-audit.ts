import { createHmac, randomBytes, sign, verify, type KeyObject } from 'node:crypto';
import { encodeFunctionData, parseAbi, type Hex } from 'viem';
import { z } from 'zod';

// Local rehearsal only. There is intentionally no transport, signer wallet or broadcast path.
const id = z.string().uuid();
const event = z.strictObject({
  id,
  organization: id,
  control: z.enum(['permission_changed', 'access_revoked', 'workspace_paused']),
  at: z.string().datetime(),
  affected: z.array(id).min(1),
});
const manifest = z.strictObject({
  version: z.literal('onleash/organization-audit/synthetic/v1'),
  chain: z.literal(11155111),
  batch: id,
  organization: id,
  representative: id,
  events: z.array(event).min(2).max(256),
});
export type OrganizationManifest = z.infer<typeof manifest>;
type Consent = (subject: string, root: Hex) => boolean;
function commitment(m: OrganizationManifest, opening: Buffer): Hex {
  if (
    opening.length !== 32 ||
    new Set(m.events.map((e) => e.id)).size !== m.events.length ||
    m.events.some((e) => e.organization !== m.organization)
  )
    throw Error('Invalid organization batch');
  return `0x${createHmac('sha256', opening).update(JSON.stringify(m)).digest('hex')}`;
}
export function draftOrganizationAudit(input: OrganizationManifest, privateKey: KeyObject) {
  const data = manifest.parse(input);
  const opening = randomBytes(32);
  const root = commitment(data, opening);
  return { data, opening, root, signature: sign(null, Buffer.from(root), privateKey) };
}
export function verifyOrganizationAudit(
  batch: ReturnType<typeof draftOrganizationAudit>,
  publicKey: KeyObject,
  expectedRoot: Hex,
) {
  const root = commitment(manifest.parse(batch.data), batch.opening);
  return (
    root === expectedRoot &&
    root === batch.root &&
    verify(null, Buffer.from(root), publicKey, batch.signature)
  );
}
export function rehearseOrganizationAnchor(
  batch: ReturnType<typeof draftOrganizationAudit>,
  publicKey: KeyObject,
  approved: Consent,
  publisherApproval: Hex,
) {
  if (!verifyOrganizationAudit(batch, publicKey, publisherApproval))
    throw Error('Unverified or changed batch');
  const people = new Set([
    batch.data.representative,
    ...batch.data.events.flatMap((e) => e.affected),
  ]);
  for (const person of people)
    if (approved(person, batch.root) !== true) throw Error('Missing or withdrawn permission');
  return encodeFunctionData({
    abi: parseAbi(['function anchor(bytes32 root)']),
    functionName: 'anchor',
    args: [batch.root],
  });
}
