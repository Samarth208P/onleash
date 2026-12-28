import { createHash, createHmac, randomBytes } from 'node:crypto';
import { resultPayloadSchema, type SignedEnvelope } from '@leash/shared';
import { encodeFunctionData, parseAbi, type Hex } from 'viem';
import { verifyEnvelope } from './signing.js';

type Keys = Parameters<typeof verifyEnvelope>[1];
const limit = 256;
const word = /^0x[0-9a-f]{64}$/;
const anchor = parseAbi(['function anchor(bytes32 root)']);

// Bind the exact signed envelope, ignoring any untrusted extra wrapper fields.
function leaf(envelope: SignedEnvelope, salt: string, index: number, size: number) {
  const { version, algorithm, key_id, payload, signature } = envelope;
  const privateDigest = createHmac('sha256', Buffer.from(salt, 'hex'))
    .update(
      JSON.stringify([
        'onleash/audit/v1',
        index,
        size,
        version,
        algorithm,
        key_id,
        payload,
        signature,
      ]),
    )
    .digest();
  return createHash('sha256').update(Buffer.of(0)).update(privateDigest).digest();
}
function parent(left: Buffer, right: Buffer) {
  return createHash('sha256').update(Buffer.of(1)).update(left).update(right).digest();
}
const hex = (bytes: Buffer): Hex => `0x${bytes.toString('hex')}`;

export interface AuditProof {
  salt: string;
  index: number;
  size: number;
  siblings: Hex[];
}

function authenticatedReport(envelope: SignedEnvelope, keys: Keys, organization: string) {
  const report = resultPayloadSchema.parse(verifyEnvelope(envelope, keys));
  if (report.organization_id !== organization) throw Error('Unexpected audit organization');
  return report;
}

/** Historical evidence only. Verification does not grant current access or publish anything. */
export function prepareAuditBatch(envelopes: SignedEnvelope[], keys: Keys, organization: string) {
  if (!Array.isArray(envelopes) || envelopes.length < 2 || envelopes.length > limit)
    throw Error('Provide 2 to 256 signed reports');
  const runs = new Set<string>();
  const proofs: AuditProof[] = [];
  let layer: Buffer[] = envelopes.map((envelope, index) => {
    const report = authenticatedReport(envelope, keys, organization);
    if (runs.has(report.run_id)) throw Error('Duplicate audit run');
    runs.add(report.run_id);
    const salt = randomBytes(32).toString('hex');
    proofs.push({ salt, index, size: envelopes.length, siblings: [] });
    return leaf(envelope, salt, index, envelopes.length);
  });
  // RFC 9162 tree shape. An unpaired rightmost subtree advances without duplication.
  for (let width = 1; layer.length > 1; width *= 2) {
    for (const proof of proofs) {
      const sibling = layer[Math.floor(proof.index / width) ^ 1];
      if (sibling) proof.siblings.push(hex(sibling));
    }
    const next: Buffer[] = [];
    for (let i = 0; i < layer.length; i += 2) {
      const left = layer[i]!,
        right = layer[i + 1];
      next.push(right ? parent(left, right) : left);
    }
    layer = next;
  }
  const root = hex(layer[0]!);
  return {
    publication: {
      root,
      calldata: encodeFunctionData({ abi: anchor, functionName: 'anchor', args: [root] }),
    },
    proofs,
  };
}

/** The verifier must obtain the root independently from a trusted anchor deployment. */
export function verifyAuditProof(
  envelope: SignedEnvelope,
  keys: Keys,
  organization: string,
  proof: AuditProof,
  root: Hex,
) {
  try {
    const { salt, index, size, siblings } = proof;
    if (
      typeof root !== 'string' ||
      !word.test(root) ||
      typeof salt !== 'string' ||
      !/^[0-9a-f]{64}$/.test(salt) ||
      !Number.isInteger(size) ||
      size < 2 ||
      size > limit ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= size ||
      !Array.isArray(siblings) ||
      siblings.length > 8
    )
      return false;
    authenticatedReport(envelope, keys, organization);
    let node = leaf(envelope, salt, index, size),
      cursor = 0;
    for (
      let position = index, count = size;
      count > 1;
      position = Math.floor(position / 2), count = Math.ceil(count / 2)
    ) {
      if ((position ^ 1) >= count) continue;
      const sibling = siblings[cursor++];
      if (typeof sibling !== 'string' || !word.test(sibling)) return false;
      const bytes = Buffer.from(sibling.slice(2), 'hex');
      node = position % 2 ? parent(bytes, node) : parent(node, bytes);
    }
    return cursor === siblings.length && hex(node) === root;
  } catch {
    return false;
  }
}
