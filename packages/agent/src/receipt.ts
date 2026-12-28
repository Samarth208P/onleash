import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { privateKeyToAccount } from 'viem/accounts';
import {
  encodeAbiParameters,
  getAddress,
  hashTypedData,
  keccak256,
  toHex,
  zeroAddress,
  zeroHash,
  type Hex,
} from 'viem';
import {
  chainPrivacy,
  buildMetaTxTypedData,
  receiptRequestHash,
  RECEIPT_SELECTOR,
  type MetaTransaction,
} from '@leash/identity';
import { proofSchema, publicKey, taskDigest, verifyProof } from './index.js';

const hex = z
  .string()
  .regex(/^0x(?:[a-fA-F0-9]{2})*$/)
  .max(8192)
  .transform((s) => s as Hex);
const address = z
  .string()
  .regex(/^0x[\da-fA-F]{40}$/)
  .transform((value) => getAddress(value));
const uint = z
  .string()
  .regex(/^(0|[1-9]\d{0,77})$/)
  .transform(BigInt)
  .refine((v) => v < 2n ** 256n);
export const receiptJobSchema = z
  .object({
    operation: z.literal('sign-receipt'),
    request_id: z.string().uuid(),
    chain_opening: z.string().regex(/^[0-9a-f]{64}$/),
    nonce: z.string().uuid(),
    expires_at: z.number().int().safe(),
    version: z.enum(['1.0.0', '1.1.0']),
    account: address,
    proof: proofSchema,
    meta: z
      .object({
        txRecord: z
          .object({
            txId: uint,
            releaseTime: uint,
            status: z.literal(1),
            params: z
              .object({
                requester: address,
                target: address,
                value: uint,
                gasLimit: uint,
                operationType: hex,
                executionSelector: hex,
                executionParams: hex,
              })
              .strict(),
            message: hex,
            resultHash: hex,
            payment: z
              .object({
                recipient: address,
                nativeTokenAmount: uint,
                erc20TokenAddress: address,
                erc20TokenAmount: uint,
              })
              .strict(),
          })
          .strict(),
        params: z
          .object({
            chainId: uint,
            nonce: uint,
            handlerContract: address,
            handlerSelector: hex,
            action: z.literal(3),
            deadline: uint,
            maxGasPrice: uint,
            signer: address,
          })
          .strict(),
        message: hex,
        signature: hex,
        data: hex,
      })
      .strict(),
  })
  .strict();
export type ReceiptJob = z.input<typeof receiptJobSchema>;
export const receiptJson = (value: unknown) =>
  JSON.stringify(value, (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
export function receiptJobToken(input: unknown, secret: string) {
  return createHmac('sha256', secret)
    .update('leash-runtime-receipt-v1\n' + receiptJson(receiptJobSchema.parse(input)))
    .digest('base64url');
}
export function executorAccount(seed: string, requestId: string) {
  if (seed.length < 32) throw Error('Executor seed must be at least 32 characters');
  z.string().uuid().parse(requestId);
  const order = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');
  const digest = createHmac('sha256', seed)
    .update('leash.executor.v1:' + requestId)
    .digest('hex');
  const key = ((BigInt('0x' + digest) % (order - 1n)) + 1n).toString(16).padStart(64, '0');
  return privateKeyToAccount(('0x' + key) as Hex);
}
/** Only a receipt of this runtime's own recent research can be signed. No caller-supplied types/domain. */
export async function signRuntimeReceipt(
  raw: unknown,
  config: { seed: string; executorSeed: string; receipt: string; maxGasPrice: bigint },
  now = Date.now(),
) {
  const job = receiptJobSchema.parse(raw),
    meta = job.meta as MetaTransaction;
  const executor = executorAccount(config.executorSeed, job.request_id);
  const { params: p, txRecord: record } = meta,
    tx = record.params;
  const proof = job.proof;
  if (
    job.expires_at <= now ||
    job.expires_at > now + 60000 ||
    proof.job.request_id !== job.request_id ||
    proof.job.operation !== 'repo-summary-v1' ||
    proof.job.expires_at < now - 300000 ||
    proof.job.expires_at > now + 60000
  )
    throw Error('A recent request-bound research proof is required');
  // Verify the original signature at its authorization time; receipt authorization has its own short expiry.
  verifyProof(proof, proof.job, publicKey(config.seed, job.request_id), proof.job.expires_at - 1);
  const binding = chainPrivacy(job.request_id, job.chain_opening);
  const expected = encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'bytes32' }],
    [receiptRequestHash(binding.accountId), binding.resultCommitment(taskDigest(proof))],
  );
  if (
    p.chainId !== 11155111n ||
    p.handlerContract !== job.account ||
    job.account === zeroAddress ||
    p.signer !== executor.address ||
    tx.requester !== executor.address ||
    tx.target !== getAddress(config.receipt) ||
    tx.target === zeroAddress ||
    tx.value !== 0n ||
    tx.gasLimit !== 5000000n ||
    tx.operationType !== keccak256(toHex('LEASH_RECEIPT')) ||
    tx.executionSelector !== RECEIPT_SELECTOR ||
    tx.executionParams !== expected ||
    p.deadline <= BigInt(Math.floor(now / 1000)) ||
    p.deadline > BigInt(Math.floor(now / 1000) + 300) ||
    p.maxGasPrice <= 0n ||
    p.maxGasPrice > config.maxGasPrice ||
    record.message !== zeroHash ||
    (job.version === '1.1.0' && record.txId !== 0n) ||
    record.resultHash !== zeroHash ||
    record.payment.recipient !== zeroAddress ||
    record.payment.nativeTokenAmount !== 0n ||
    record.payment.erc20TokenAddress !== zeroAddress ||
    record.payment.erc20TokenAmount !== 0n ||
    meta.signature !== '0x' ||
    meta.data !== RECEIPT_SELECTOR + expected.slice(2)
  )
    throw Error('Receipt payload is outside runtime policy');
  const typed = buildMetaTxTypedData(meta, job.account, 11155111, job.version);
  // The SDK helper hashes tx records; preserve its hash binding and allow only the receipt handler.
  const { GUARD_CONTROLLER_FUNCTION_SELECTORS } = await import('@bloxchain/sdk');
  if (
    p.handlerSelector !==
      GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR ||
    meta.message !== hashTypedData(typed)
  )
    throw Error('Receipt typed data differs from the contract message');
  return executor.signTypedData(typed);
}
