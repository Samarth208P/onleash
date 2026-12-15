import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
  type JsonWebKey,
} from 'node:crypto';
import {
  resultPayloadSchema,
  isSuccessfulCheck,
  type CheckName,
  type CheckOutcome,
  type SignedEnvelope,
} from '@onleash/shared';

const prefix = 'leash.v1.Ed25519.';
export function createResultSigner(privateKeyPem: string) {
  const privateKey = createPrivateKey(privateKeyPem);
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Signing key must be Ed25519');
  const publicKey = createPublicKey(privateKey);
  const keyId = createHash('sha256')
    .update(publicKey.export({ type: 'spki', format: 'der' }))
    .digest('base64url');
  return {
    keyId,
    jwks: {
      keys: [{ ...publicKey.export({ format: 'jwk' }), kid: keyId, alg: 'EdDSA', use: 'sig' }],
    },
    sign(payload: unknown): SignedEnvelope {
      const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
      return {
        version: '1',
        algorithm: 'Ed25519',
        key_id: keyId,
        payload: encoded,
        signature: sign(null, Buffer.from(`${prefix}${keyId}.${encoded}`), privateKey).toString(
          'base64url',
        ),
      };
    },
  };
}

/** Fetch trusted JWKS from a configured onleash origin. Never trust a key supplied with a result. */
export function verifyEnvelope<T>(
  envelope: SignedEnvelope,
  jwks: { keys: (JsonWebKey & { kid?: string })[] },
): T {
  if (
    envelope.version !== '1' ||
    envelope.algorithm !== 'Ed25519' ||
    envelope.payload.length > 262144 ||
    !/^[A-Za-z0-9_-]+$/.test(envelope.payload) ||
    !/^[A-Za-z0-9_-]{86}$/.test(envelope.signature)
  )
    throw new Error('Invalid signed envelope');
  const jwk = jwks.keys.find((key) => key.kid === envelope.key_id);
  if (!jwk || jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || jwk.d)
    throw new Error('Untrusted signing key');
  const key = createPublicKey({ key: jwk, format: 'jwk' });
  if (
    !verify(
      null,
      Buffer.from(`${prefix}${envelope.key_id}.${envelope.payload}`),
      key,
      Buffer.from(envelope.signature, 'base64url'),
    )
  )
    throw new Error('Invalid signature');
  return JSON.parse(Buffer.from(envelope.payload, 'base64url').toString('utf8')) as T;
}

/** The previously verified interactive proof can be carried forward with its original timestamps. */
export function currentWalletProof(check: CheckOutcome | undefined, now = Date.now()): boolean {
  if (
    !check ||
    check.result !== 'verified' ||
    check.method !== 'signed_challenge' ||
    check.detail?.role !== 'agent_wallet' ||
    check.detail?.chain_id !== 11155111 ||
    !check.evidence?.some(
      (e) =>
        e.kind === 'challenge_id' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(e.ref),
    ) ||
    !check.expires_at
  )
    return false;
  const age = now - Date.parse(check.observed_at);
  return age >= -5000 && age < 3600000 && Date.parse(check.expires_at) > now;
}

/** Admission helper: verifies authenticity, audience, freshness, and the receiver's required checks. */
export function verifyResult(
  envelope: SignedEnvelope,
  jwks: Parameters<typeof verifyEnvelope>[1],
  expected: {
    organizationId: string;
    requestId: string;
    requiredChecks: CheckName[];
    now?: Date;
    maxAgeMs?: number;
    acceptUnexpiredWalletProof?: boolean;
  },
) {
  const payload = resultPayloadSchema.parse(verifyEnvelope(envelope, jwks));
  const now = (expected.now ?? new Date()).getTime();
  if (
    payload.organization_id !== expected.organizationId ||
    payload.request_id !== expected.requestId ||
    payload.run_id !== payload.latest_run_id
  )
    throw new Error('Result audience or run does not match');
  if (
    Date.parse(payload.issued_at) > now + 5000 ||
    Date.parse(payload.expires_at) <= now ||
    Date.parse(payload.deadline) <= now
  )
    throw new Error('Result is expired or not yet valid');
  for (const name of new Set<CheckName>(['operator_consent', ...expected.requiredChecks])) {
    const check = payload.checks[name];
    if (
      !payload.requested_checks.includes(name) ||
      !isSuccessfulCheck(name, check) ||
      Date.parse(check.observed_at) > now + 5000 ||
      (name === 'agent_wallet_control' && expected.acceptUnexpiredWalletProof
        ? !currentWalletProof(check, now)
        : now - Date.parse(check.observed_at) > (expected.maxAgeMs ?? 300_000)) ||
      (check.expires_at && Date.parse(check.expires_at) <= now)
    )
      throw new Error(`Check is missing, unsuccessful or stale: ${name}`);
  }
  return payload;
}
