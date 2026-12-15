import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { verifyMessage, type Address, type Hex } from 'viem';
import type { CheckOutcome } from '@onleash/shared';

export interface Challenge {
  id: string;
  request_id: string;
  kind: 'wallet' | 'agent';
  subject: string;
  role: 'agent_wallet' | 'operator_wallet' | 'payment_address' | 'agent_signing';
  audience: string;
  endpoint?: string;
  issued_at: string;
  expires_at: string;
  message: string;
}

/** Persistence/atomic consumption belongs to the caller. Never verify client-supplied text. */
export function createChallenge(
  input: Omit<Challenge, 'message' | 'issued_at' | 'expires_at'>,
  now = new Date(),
  ttlMs = 300_000,
): Challenge {
  const issued_at = now.toISOString();
  const expires_at = new Date(now.getTime() + ttlMs).toISOString();
  const message = [
    'onleash control challenge v1',
    `Audience: ${input.audience}`,
    `Request: ${input.request_id}`,
    `Challenge: ${input.id}`,
    `Kind: ${input.kind}`,
    `Subject: ${input.subject}`,
    `Role: ${input.role}`,
    'Chain: eip155:11155111',
    `Endpoint: ${input.endpoint ?? 'not_applicable'}`,
    `Nonce: ${randomBytes(32).toString('hex')}`,
    `Issued at: ${issued_at}`,
    `Expires at: ${expires_at}`,
    'This signature proves control for this request only. It does not authorize a transaction.',
  ].join('\n');
  return { ...input, issued_at, expires_at, message };
}

export function assertAgentPublicKey(publicKey: string): void {
  const key = createPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('An Ed25519 public key is required');
}

export async function verifyChallenge(
  challenge: Challenge,
  signature: string,
  now = new Date(),
): Promise<CheckOutcome> {
  let valid = false;
  if (
    now.getTime() < Date.parse(challenge.expires_at) &&
    now.getTime() >= Date.parse(challenge.issued_at)
  ) {
    try {
      if (challenge.kind === 'wallet') {
        valid =
          /^0x[0-9a-fA-F]{130}$/.test(signature) &&
          (await verifyMessage({
            address: challenge.subject as Address,
            message: challenge.message,
            signature: signature as Hex,
          }));
      } else {
        assertAgentPublicKey(challenge.subject);
        valid =
          /^[A-Za-z0-9_-]{86}$/.test(signature) &&
          verify(
            null,
            Buffer.from(challenge.message),
            challenge.subject,
            Buffer.from(signature, 'base64url'),
          );
      }
    } catch {
      valid = false;
    }
  }
  return {
    result: valid ? 'verified' : 'failed',
    method: 'signed_challenge',
    observed_at: now.toISOString(),
    expires_at: challenge.expires_at,
    evidence: [{ kind: 'challenge_id', ref: challenge.id }],
    detail: { role: challenge.role, chain_id: 11155111 },
  };
}
