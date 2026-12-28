import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  encodeAbiParameters,
  hashTypedData,
  keccak256,
  recoverTypedDataAddress,
  toHex,
  zeroAddress,
  zeroHash,
  type Hex,
} from 'viem';
import { GUARD_CONTROLLER_FUNCTION_SELECTORS } from '@bloxchain/sdk';
import {
  chainPrivacy,
  newChainOpening,
  buildMetaTxTypedData,
  receiptRequestHash,
  RECEIPT_SELECTOR,
  type MetaTransaction,
} from '@leash/identity';
import { attest, summarize, taskDigest } from '../src/index.js';
import {
  executorAccount,
  receiptJson,
  receiptJobToken,
  signRuntimeReceipt,
} from '../src/receipt.js';

const config = {
  seed: 's'.repeat(32),
  executorSeed: 'e'.repeat(32),
  receipt: '0x1111111111111111111111111111111111111111',
  maxGasPrice: 10000000000n,
};
function fixture() {
  const now = Date.now(),
    id = randomUUID(),
    account = '0x2222222222222222222222222222222222222222' as const;
  const executor = executorAccount(config.executorSeed, id);
  const proof = attest(
    config.seed,
    {
      request_id: id,
      repo: 'owner/repo',
      nonce: randomUUID(),
      expires_at: now + 30000,
      operation: 'repo-summary-v1',
      commit: 'a'.repeat(40),
    },
    summarize('a'.repeat(40), '# Research\n\nA bounded repository research result.'),
  );
  const opening = newChainOpening();
  const binding = chainPrivacy(id, opening);
  const params = encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'bytes32' }],
    [receiptRequestHash(binding.accountId), binding.resultCommitment(taskDigest(proof))],
  );
  const meta: MetaTransaction = {
    txRecord: {
      txId: 0n,
      releaseTime: BigInt(Math.floor(now / 1000) + 60),
      status: 1,
      message: zeroHash,
      resultHash: zeroHash,
      params: {
        requester: executor.address,
        target: config.receipt as Hex,
        value: 0n,
        gasLimit: 5000000n,
        operationType: keccak256(toHex('LEASH_RECEIPT')),
        executionSelector: RECEIPT_SELECTOR,
        executionParams: params,
      },
      payment: {
        recipient: zeroAddress,
        nativeTokenAmount: 0n,
        erc20TokenAddress: zeroAddress,
        erc20TokenAmount: 0n,
      },
    },
    params: {
      chainId: 11155111n,
      nonce: 0n,
      handlerContract: account,
      handlerSelector: GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
      action: 3,
      deadline: BigInt(Math.floor(now / 1000) + 240),
      maxGasPrice: config.maxGasPrice,
      signer: executor.address,
    },
    message: zeroHash,
    signature: '0x',
    data: (RECEIPT_SELECTOR + params.slice(2)) as Hex,
  };
  meta.message = hashTypedData(buildMetaTxTypedData(meta, account, 11155111, '1.1.0'));
  return {
    now,
    id,
    executor,
    account,
    meta,
    raw: JSON.parse(
      receiptJson({
        operation: 'sign-receipt',
        request_id: id,
        chain_opening: opening,
        nonce: randomUUID(),
        expires_at: now + 30000,
        account,
        version: '1.1.0',
        proof,
        meta,
      }),
    ),
  };
}
describe('runtime receipt authority', () => {
  it('derives stable, distinct per-request keys and signs only its own receipt', async () => {
    const f = fixture();
    expect(executorAccount(config.executorSeed, f.id).address).toBe(f.executor.address);
    expect(executorAccount(config.executorSeed, randomUUID()).address).not.toBe(f.executor.address);
    const signature = await signRuntimeReceipt(f.raw, config, f.now);
    expect(
      await recoverTypedDataAddress({
        ...buildMetaTxTypedData(f.meta, f.account, 11155111, '1.1.0'),
        signature,
      }),
    ).toBe(f.executor.address);
    expect(receiptJobToken(f.raw, 'j'.repeat(32))).not.toBe(
      receiptJobToken({ ...f.raw, nonce: randomUUID() }, 'j'.repeat(32)),
    );
  });
  it.each([
    'target',
    'value',
    'selector',
    'params',
    'signer',
    'account',
    'chain',
    'fee',
    'deadline',
    'payment',
    'proof',
    'opening',
    'data',
    'hash',
    'action',
    'expired',
    'foreign-request',
    'version',
  ])('refuses altered %s', async (field) => {
    const { raw, now } = fixture();
    const p = raw.meta.params,
      tx = raw.meta.txRecord.params;
    switch (field) {
      case 'target':
        tx.target = zeroAddress;
        break;
      case 'value':
        tx.value = '1';
        break;
      case 'selector':
        tx.executionSelector = '0x12345678';
        break;
      case 'params':
        tx.executionParams = '0x';
        break;
      case 'signer':
        p.signer = zeroAddress;
        break;
      case 'account':
        raw.account = config.receipt;
        break;
      case 'chain':
        p.chainId = '1';
        break;
      case 'fee':
        p.maxGasPrice = (config.maxGasPrice + 1n).toString();
        break;
      case 'deadline':
        p.deadline = String(Math.floor(now / 1000) + 301);
        break;
      case 'payment':
        raw.meta.txRecord.payment.nativeTokenAmount = '1';
        break;
      case 'opening':
        raw.chain_opening = newChainOpening();
        break;
      case 'proof':
        raw.proof.summary.heading = 'Fabricated';
        break;
      case 'data':
        raw.meta.data = '0x';
        break;
      case 'hash':
        raw.meta.message = zeroHash;
        break;
      case 'action':
        p.action = 4;
        break;
      case 'expired':
        raw.expires_at = now - 1;
        break;
      case 'foreign-request':
        raw.request_id = randomUUID();
        break;
      case 'version':
        raw.version = '1.0.0';
        break;
    }
    await expect(signRuntimeReceipt(raw, config, now)).rejects.toThrow();
  });
});
