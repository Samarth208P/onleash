import { z } from 'zod';

/** The trusted onleash API. Verification keys come only from here, never from a submitted envelope. */
export const apiUrl = () => process.env.LEASH_API_URL || 'http://127.0.0.1:3002';

export const envelopeSchema = z.object({
  version: z.literal('1'),
  algorithm: z.literal('Ed25519'),
  key_id: z.string().max(128),
  payload: z.string().max(262144),
  signature: z.string().max(100),
});
export type Envelope = z.infer<typeof envelopeSchema>;

const jwksSchema = z.object({
  keys: z
    .array(
      z
        .object({
          kty: z.literal('OKP'),
          crv: z.literal('Ed25519'),
          kid: z.string().max(128),
          x: z.string().max(100),
          alg: z.literal('EdDSA'),
          use: z.literal('sig'),
        })
        .strict(),
    )
    .max(32),
});

export async function trustedKeys() {
  const response = await fetch(apiUrl() + '/.well-known/leash-keys', {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
  });
  if (!response.ok) throw Error('Trusted keys unavailable');
  return jwksSchema.parse(await response.json());
}
