import { randomBytes } from 'node:crypto';
import { getAddress, verifyTypedData, zeroAddress, type Address, type Hex } from 'viem';
import { SEPOLIA_CHAIN_ID } from './chain.js';

export type ApprovalPurpose = 'publication' | 'account_policy';
export interface ApprovalScope {
  purpose: ApprovalPurpose;
  audience: string;
  organizationId: string;
  requestId: string;
  operator: Address;
  intentDigest: Hex;
}
export interface ApprovalChallenge extends ApprovalScope {
  nonce: Hex;
  issuedAt: number;
  expiresAt: number;
}
const maxLifetime = 300;
const fields = [
  { name: 'audience', type: 'string' },
  { name: 'organizationId', type: 'string' },
  { name: 'requestId', type: 'string' },
  { name: 'operator', type: 'address' },
  { name: 'intentDigest', type: 'bytes32' },
  { name: 'nonce', type: 'bytes32' },
  { name: 'issuedAt', type: 'uint64' },
  { name: 'expiresAt', type: 'uint64' },
] as const;
const word = /^0x[0-9a-fA-F]{64}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Deadline and clock in Unix seconds. The caller derives the scope from the server-side preview. */
export function newApproval(
  scope: ApprovalScope,
  deadline: number,
  now = Math.floor(Date.now() / 1000),
): ApprovalChallenge {
  const challenge: ApprovalChallenge = {
    ...scope,
    operator: getAddress(scope.operator),
    nonce: `0x${randomBytes(32).toString('hex')}`,
    issuedAt: now,
    expiresAt: Math.min(now + maxLifetime, deadline),
  };
  approvalTypedData(challenge);
  return challenge;
}
export function approvalTypedData(c: ApprovalChallenge) {
  const url = new URL(c.audience);
  if (
    url.origin !== c.audience ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname))
    )
  )
    throw new Error('Invalid approval origin');
  if (
    !['publication', 'account_policy'].includes(c.purpose) ||
    !uuid.test(c.requestId) ||
    !uuid.test(c.organizationId) ||
    !word.test(c.intentDigest) ||
    !word.test(c.nonce) ||
    getAddress(c.operator) === zeroAddress ||
    !Number.isSafeInteger(c.issuedAt) ||
    !Number.isSafeInteger(c.expiresAt) ||
    c.issuedAt < 0 ||
    c.expiresAt <= c.issuedAt ||
    c.expiresAt - c.issuedAt > maxLifetime
  )
    throw new Error('Invalid approval challenge');
  const primaryType = c.purpose === 'publication' ? 'PublicationApproval' : 'AccountPolicyApproval';
  return {
    domain: { name: 'onleash Onboarding', version: '1', chainId: SEPOLIA_CHAIN_ID },
    primaryType,
    types: { [primaryType]: fields },
    message: {
      audience: c.audience,
      organizationId: c.organizationId,
      requestId: c.requestId,
      operator: c.operator,
      intentDigest: c.intentDigest,
      nonce: c.nonce,
      issuedAt: BigInt(c.issuedAt),
      expiresAt: BigInt(c.expiresAt),
    },
  } as const;
}
/** EOA-only. Verify the stored challenge; consumption and the current scope check belong in one database transaction. */
export async function verifyApproval(
  c: ApprovalChallenge,
  signature: string,
  now = Math.floor(Date.now() / 1000),
) {
  if (
    !Number.isSafeInteger(now) ||
    now < c.issuedAt ||
    now >= c.expiresAt ||
    !/^0x[0-9a-fA-F]{130}$/.test(signature)
  )
    return false;
  try {
    return await verifyTypedData({
      ...approvalTypedData(c),
      address: c.operator,
      signature: signature as Hex,
    });
  } catch {
    return false;
  }
}
