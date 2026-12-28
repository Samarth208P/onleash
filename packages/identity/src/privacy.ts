import { createHmac, randomBytes } from 'node:crypto';
import { agentRecordSchema, httpsUrlSchema, type AgentRecord } from '@leash/shared';
import type { Hex } from 'viem';

export function newChainOpening(): string {
  return randomBytes(32).toString('hex');
}

/** The opening belongs only in private storage and the authorized receiver's signed report. */
export function chainPrivacy(requestId: string, opening: string) {
  if (
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(requestId) ||
    typeof opening !== 'string' ||
    !/^[0-9a-f]{64}$/.test(opening) ||
    /^0+$/.test(opening)
  )
    throw Error('Invalid private chain binding');
  const derive = (purpose: string, data = '') =>
    createHmac('sha256', Buffer.from(opening, 'hex'))
      .update(JSON.stringify(['onleash/sepolia/v1', purpose, requestId, data]))
      .digest('hex');
  // UUID-shaped opaque identifiers preserve factory and resolver salt encoding.
  function reference(purpose: string) {
    const h = derive(purpose);
    return [
      h.slice(0, 8),
      h.slice(8, 12),
      '4' + h.slice(13, 16),
      '8' + h.slice(17, 20),
      h.slice(20, 32),
    ].join('-');
  }
  const identityId = reference('identity');
  return {
    identityId,
    label: 'proof-' + identityId.replaceAll('-', ''),
    accountId: reference('account'),
    agentCommitment(agent: AgentRecord): Hex {
      const record = agentRecordSchema.parse(agent);
      const fields = [httpsUrlSchema.parse(record.endpoint), record.governed_account ?? null];
      return ('0x' + derive('agent', JSON.stringify(fields))) as Hex;
    },
    resultCommitment(digest: string): Hex {
      if (!/^0x[0-9a-f]{64}$/i.test(digest) || /^0x0{64}$/i.test(digest))
        throw Error('Invalid private result digest');
      return ('0x' + derive('result', digest.toLowerCase())) as Hex;
    },
  };
}

/** Exact public ERC-8004 projection. No caller-supplied text, URLs or signing roles. */
export function publicRegistration(name: string, commitment: Hex) {
  return {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name,
    description: 'Onleash agent',
    services: [{ name: 'ENS', endpoint: name }],
    active: true,
    x402Support: false,
    commitment,
  };
}
