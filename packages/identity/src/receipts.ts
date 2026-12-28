import {
  GuardController,
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  TxAction,
  TxStatus,
  assertInnerSuccess,
  readInnerOutcomes,
  type MetaTransaction,
} from '@bloxchain/sdk';
import { basicAccountAbi } from '@bloxchain/sdk/abi/BasicAccount';
import type { CheckOutcome } from '@leash/shared';
import {
  encodeAbiParameters,
  encodeFunctionData,
  getContract,
  isAddressEqual,
  keccak256,
  parseAbi,
  toHex,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { sepolia } from 'viem/chains';
import { confirmIntent, SEPOLIA_CHAIN_ID, type TransactionExecutor } from './chain.js';
import {
  accountPolicyDigest,
  readAccountPolicy,
  receiptRequestHash,
  RECEIPT_SELECTOR,
  type AccountPolicy,
} from './governed.js';

const receiptAbi = parseAbi([
  'function organizer() view returns (address)',
  'function permissions(bytes32) view returns (address account,uint64 expiresAt)',
  'function receipts(bytes32) view returns (bytes32)',
  'function authorize(bytes32,address,uint64)',
  'function revoke(bytes32)',
]);

interface ReceiptObservation {
  client: PublicClient;
  requestId: string;
  account: Address;
  /** Must be independently trusted by the receiver, e.g. its configured receipt deployment. */
  receipt: Address;
  expectedResultHash?: Hex;
}

function requireHash(hash: Hex) {
  if (!/^0x[0-9a-f]{64}$/i.test(hash) || hash.toLowerCase() === zeroHash)
    throw new Error('A nonzero 32-byte research result hash is required');
}

async function observe(input: ReceiptObservation, atBlock?: bigint) {
  if ((await input.client.getChainId()) !== SEPOLIA_CHAIN_ID)
    throw new Error('Only Sepolia is supported');
  const request = receiptRequestHash(input.requestId);
  const block = await input.client.getBlock(
    atBlock === undefined ? { blockTag: 'latest' } : { blockNumber: atBlock },
  );
  const read = getContract({ address: input.receipt, abi: receiptAbi, client: input.client }).read;
  const at = { blockNumber: block.number };
  const [[permitted, expiresAt], hash] = await Promise.all([
    read.permissions([request], at),
    read.receipts([request], at),
  ]);
  if ((await input.client.getBlock(at)).hash !== block.hash)
    throw new Error('Receipt observation block changed');
  return {
    block,
    permitted,
    expiresAt,
    hash,
    active:
      !isAddressEqual(permitted, zeroAddress) &&
      isAddressEqual(permitted, input.account) &&
      expiresAt > block.timestamp &&
      expiresAt > BigInt(Math.floor(Date.now() / 1000)),
  };
}

/** Verify both the immutable result hash and the current authorization at the same mined block. */
export async function readResearchReceipt(
  input: ReceiptObservation,
  atBlock?: bigint,
): Promise<CheckOutcome> {
  const common = { method: 'research_receipt_readback', observed_at: new Date().toISOString() };
  try {
    if (input.expectedResultHash !== undefined) requireHash(input.expectedResultHash);
    const { block, hash, active, permitted, expiresAt } = await observe(input, atBlock);
    const reason = !active
      ? 'authorization_inactive'
      : hash === zeroHash
        ? 'receipt_missing'
        : input.expectedResultHash && hash.toLowerCase() !== input.expectedResultHash.toLowerCase()
          ? 'hash_mismatch'
          : undefined;
    const validUntil = Math.floor(Date.now() / 1000) + 300;
    return {
      ...common,
      result: reason ? 'failed' : 'verified',
      ...(active
        ? { expires_at: new Date(Math.min(validUntil, Number(expiresAt)) * 1000).toISOString() }
        : {}),
      evidence: [{ kind: 'block', ref: `eip155:${SEPOLIA_CHAIN_ID}:${block.number}` }],
      detail: {
        receipt: input.receipt,
        account: permitted,
        result_hash: hash,
        block_hash: block.hash,
        expires_at_unix: expiresAt.toString(),
        ...(reason ? { reason } : {}),
      },
    };
  } catch {
    return { ...common, result: 'unavailable', detail: { reason: 'receipt_read_failed' } };
  }
}

interface ReceiptWrite {
  client: PublicClient;
  requestId: string;
  account: Address;
  policy: AccountPolicy;
  /** The caller verifies the stored participant approval before invoking a signer. */
  approvedPolicyDigest: Hex;
  execute: TransactionExecutor;
}
async function verifyPolicy(input: ReceiptWrite) {
  if (
    accountPolicyDigest(input.requestId, input.policy) !== input.approvedPolicyDigest ||
    (await readAccountPolicy(input.client, input.account, input.policy, input.requestId)).result !==
      'verified'
  )
    throw new Error('Current account policy does not match the approved request');
}

/** The organizer explicitly signs this call; the participant policy digest alone cannot authorize it. */
export async function authorizeResearchReceipt(
  input: ReceiptWrite & { organizer: Address; expiresAt: bigint },
): Promise<Hex> {
  await verifyPolicy(input);
  const observation = { ...input, receipt: input.policy.receipt };
  const before = await observe(observation);
  const organizer = await input.client.readContract({
    address: input.policy.receipt,
    abi: receiptAbi,
    functionName: 'organizer',
    blockNumber: before.block.number,
  });
  if (
    !isAddressEqual(organizer, input.organizer) ||
    input.expiresAt <= before.block.timestamp ||
    input.expiresAt <= BigInt(Math.floor(Date.now() / 1000)) ||
    input.expiresAt >= 1n << 64n
  )
    throw new Error('Invalid receipt organizer or authorization expiry');
  const intent = {
    operation_id: `${input.requestId}:receipt:authorize`,
    authorization_digest: input.approvedPolicyDigest,
    chain_id: SEPOLIA_CHAIN_ID,
    sender: organizer,
    to: input.policy.receipt,
    data: encodeFunctionData({
      abi: receiptAbi,
      functionName: 'authorize',
      args: [receiptRequestHash(input.requestId), input.account, input.expiresAt],
    }),
    value: 0n,
  } as const;
  // Existing grants may be reconciled only from an identical journaled transaction.
  if (
    before.permitted !== zeroAddress &&
    !(await input.execute.resume(intent.operation_id, intent.authorization_digest))
  )
    throw new Error('Request already has a receipt authorization');
  const tx = await confirmIntent(input.client, input.execute, intent);
  const after = await observe(observation);
  if (!after.active || after.expiresAt !== input.expiresAt)
    throw new Error('Receipt authorization readback failed');
  return tx.transactionHash;
}

/**
 * Withdraw this request's permission even after operator consent or the policy expired.
 * ResearchReceipt.revoke is organizer-only and leaves the published hash immutable.
 */
export async function revokeResearchReceipt(input: {
  client: PublicClient;
  requestId: string;
  receipt: Address;
  organizer: Address;
  execute: TransactionExecutor;
}): Promise<Hex> {
  if ((await input.client.getChainId()) !== SEPOLIA_CHAIN_ID)
    throw new Error('Only Sepolia is supported');
  const request = receiptRequestHash(input.requestId);
  const read = getContract({ client: input.client, address: input.receipt, abi: receiptAbi }).read;
  if (!isAddressEqual(await read.organizer(), input.organizer))
    throw new Error('Expected the receipt organizer');
  const data = encodeFunctionData({ abi: receiptAbi, functionName: 'revoke', args: [request] });
  const tx = await confirmIntent(input.client, input.execute, {
    operation_id: `${input.requestId}:receipt:revoke`,
    chain_id: SEPOLIA_CHAIN_ID,
    sender: input.organizer,
    to: input.receipt,
    value: 0n,
    data,
    authorization_digest: keccak256(
      encodeAbiParameters(
        [{ type: 'address' }, { type: 'address' }, { type: 'bytes' }],
        [input.organizer, input.receipt, data],
      ),
    ),
  });
  const [permitted, expiresAt] = await read.permissions([request]);
  if (permitted !== zeroAddress || expiresAt !== 0n)
    throw new Error('Receipt authorization was not revoked');
  return tx.transactionHash;
}

/** Sign a single zero-value research receipt with the restricted executor and relay it through the approved broadcaster. */
export async function submitGovernedReceipt(
  input: ReceiptWrite & {
    resultHash: Hex;
    maxGasPrice: bigint;
    signReceipt: (meta: MetaTransaction, domainVersion: string) => Promise<Hex>;
  },
): Promise<CheckOutcome> {
  requireHash(input.resultHash);
  if (input.maxGasPrice <= 0n) throw new Error('A positive gas price cap is required');
  await verifyPolicy(input);
  const observation = {
    ...input,
    receipt: input.policy.receipt,
    expectedResultHash: input.resultHash,
  };
  const before = await observe(observation);
  if (
    !before.active ||
    (before.hash !== zeroHash && before.hash.toLowerCase() !== input.resultHash.toLowerCase())
  )
    throw new Error('Research receipt unavailable for this account and result');
  const { client, account, policy } = input;
  const id = `${input.requestId}:receipt:submit`;
  const digest = keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'address' }],
      [input.approvedPolicyDigest, input.resultHash, account],
    ),
  );
  let intent = await input.execute.resume(id, digest);
  if (!intent) {
    if (before.hash !== zeroHash) return readResearchReceipt(observation);
    const guard = new GuardController(client, undefined, account, sepolia, policy.executor);
    const handler = GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR;
    const ttl = before.expiresAt - before.block.timestamp;
    const auth = await guard.createMetaTxParams(
      account,
      handler,
      TxAction.SIGN_META_REQUEST_AND_APPROVE,
      ttl < 300n ? ttl : 300n,
      input.maxGasPrice,
      policy.executor,
    );
    const params = encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'bytes32' }],
      [receiptRequestHash(input.requestId), input.resultHash],
    );
    const operationType = keccak256(toHex('LEASH_RECEIPT'));
    const meta = await guard.generateUnsignedMetaTransactionForNew(
      policy.executor,
      policy.receipt,
      0n,
      5_000_000n,
      operationType,
      RECEIPT_SELECTOR,
      params,
      auth,
    );
    const request = meta.txRecord.params;
    if (
      !isAddressEqual(request.requester, policy.executor) ||
      !isAddressEqual(request.target, policy.receipt) ||
      request.value !== 0n ||
      request.gasLimit !== 5_000_000n ||
      request.executionParams !== params ||
      request.executionSelector !== RECEIPT_SELECTOR ||
      request.operationType !== operationType ||
      meta.params.action !== TxAction.SIGN_META_REQUEST_AND_APPROVE ||
      !isAddressEqual(meta.params.signer, policy.executor) ||
      !isAddressEqual(meta.params.handlerContract, account) ||
      meta.params.handlerSelector !== handler ||
      meta.params.chainId !== BigInt(SEPOLIA_CHAIN_ID) ||
      meta.params.maxGasPrice !== input.maxGasPrice ||
      meta.params.deadline <= before.block.timestamp ||
      meta.params.deadline > before.expiresAt
    )
      throw new Error('Unsigned receipt message does not match the requested action');
    meta.signature = await input.signReceipt(meta, await guard.protocolVersion());
    intent = {
      operation_id: id,
      authorization_digest: digest,
      chain_id: SEPOLIA_CHAIN_ID,
      sender: policy.broadcaster,
      // eth_estimateGas may succeed when the account catches an out-of-gas inner call.
      gas: 8_000_000n,
      to: account,
      value: 0n,
      data: encodeFunctionData({
        abi: basicAccountAbi,
        functionName: 'requestAndApproveExecution',
        args: [meta],
      }),
    };
  }
  const receipt = await confirmIntent(client, input.execute, intent);
  assertInnerSuccess(receipt, { address: account, failOnCancelled: true });
  const inner = readInnerOutcomes(receipt, { address: account });
  if (inner.length !== 1 || inner[0]!.status !== TxStatus.COMPLETED)
    throw new Error('Missing completed governed execution');
  const result = await readResearchReceipt(observation);
  return {
    ...result,
    evidence: [{ kind: 'transaction', ref: receipt.transactionHash }, ...(result.evidence ?? [])],
  };
}
