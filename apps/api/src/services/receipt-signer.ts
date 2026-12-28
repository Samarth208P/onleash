import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { agentEndpoint, readBounded } from '@leash/agent';
import { receiptJson, receiptJobToken } from '@leash/agent/receipt';
import type { MetaTransaction } from '@leash/identity';
import { qualifiedDigest, checkOutcomeSchema } from '@leash/shared';
import type { Address, Hex } from 'viem';

type ReceiptSignerConfig = { mode: 'wallet' } | { mode: 'runtime'; origin: string; secret: string };
type SignReceipt = (meta: MetaTransaction, version: string) => Promise<Hex>;

/** Research runtime configuration never implicitly grants receipt-signing authority. */
export function receiptSignerConfig(env: NodeJS.ProcessEnv): ReceiptSignerConfig {
  if (env.LEASH_RECEIPT_SIGNER === 'wallet') return { mode: 'wallet' };
  if (env.LEASH_RECEIPT_SIGNER !== 'runtime')
    throw new Error('Set LEASH_RECEIPT_SIGNER explicitly to wallet or runtime');
  const config = z
    .object({ LEASH_RUNTIME_URL: z.string(), LEASH_RUNTIME_SECRET: z.string().min(32) })
    .safeParse(env);
  if (!config.success)
    throw new Error('Runtime receipt signing requires a trusted runtime origin and secret');
  // Validate the same origin constraints as every runtime request, without disclosing values.
  try {
    agentEndpoint(config.data.LEASH_RUNTIME_URL, '00000000-0000-4000-8000-000000000000');
  } catch {
    throw new Error('Runtime receipt signing requires a trusted runtime origin and secret');
  }
  return {
    mode: 'runtime',
    origin: config.data.LEASH_RUNTIME_URL,
    secret: config.data.LEASH_RUNTIME_SECRET,
  };
}

export function createReceiptSigner(input: {
  config: ReceiptSignerConfig;
  requestId: string;
  opening: string;
  endpoint: string | undefined;
  account: Address;
  resultHash: Hex;
  check: () => Promise<unknown>;
  currentProof: () => Promise<unknown>;
  signWallet: SignReceipt;
}): SignReceipt {
  const config = input.config;
  if (config.mode === 'wallet')
    return async (meta, version) => {
      await input.check();
      const signature = await input.signWallet(meta, version);
      await input.check();
      return signature;
    };
  const endpoint = agentEndpoint(config.origin, input.requestId);
  if (input.endpoint !== endpoint) throw new Error('Managed runtime endpoint required');
  return async (meta, version) => {
    await input.check();
    const outcome = checkOutcomeSchema.parse(await input.currentProof());
    if (qualifiedDigest(outcome) !== input.resultHash)
      throw new Error('Current research proof required');
    const job = JSON.parse(
      receiptJson({
        operation: 'sign-receipt',
        request_id: input.requestId,
        chain_opening: input.opening,
        nonce: randomUUID(),
        expires_at: Date.now() + 30000,
        version,
        account: input.account,
        proof: outcome.detail?.proof,
        meta,
      }),
    );
    const response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + receiptJobToken(job, config.secret),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: job.nonce,
        method: 'message/send',
        params: {
          message: {
            kind: 'message',
            role: 'user',
            messageId: job.nonce,
            parts: [{ kind: 'data', data: job }],
          },
        },
      }),
    });
    const result = z
      .object({
        jsonrpc: z.literal('2.0'),
        id: z.literal(job.nonce),
        result: z.object({ signature: z.string().regex(/^0x[\da-f]{130}$/i) }),
      })
      .parse(JSON.parse(await readBounded(response, 2048)));
    await input.check();
    return result.result.signature as Hex;
  };
}
