import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
import {
  chainPrivacy,
  newChainOpening,
  buildMetaTxTypedData,
  receiptRequestHash,
  RECEIPT_SELECTOR,
  type MetaTransaction,
} from '@leash/identity';
import { attest, summarize, taskDigest } from '@leash/agent';
import { executorAccount } from '@leash/agent/receipt';
import type { CheckOutcome } from '@leash/shared';
import { createRuntime } from '../../../packages/agent/src/server.js';
import { createReceiptSigner, receiptSignerConfig } from '../src/services/receipt-signer.js';

afterEach(() => vi.unstubAllGlobals());
const signerConfig = {
  seed: 's'.repeat(32),
  secret: 'j'.repeat(32),
  executorSeed: 'e'.repeat(32),
  receipt: '0x1111111111111111111111111111111111111111',
  maxGasPrice: 10000000000n,
};

function fixture() {
  const requestId = randomUUID();
  const account = '0x2222222222222222222222222222222222222222' as const;
  const executor = executorAccount(signerConfig.executorSeed, requestId);
  const proof = attest(
    signerConfig.seed,
    {
      request_id: requestId,
      repo: 'owner/research',
      commit: 'a'.repeat(40),
      nonce: randomUUID(),
      operation: 'repo-summary-v1',
      expires_at: Date.now() + 30000,
    },
    summarize('a'.repeat(40), '# Research\n\nThis repository has a bounded research task.'),
  );
  const resultHash = taskDigest(proof) as Hex;
  const outcome: CheckOutcome = {
    result: 'passed',
    observed_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 300000).toISOString(),
    detail: { rubric: 'repo-summary-v1', proof },
    evidence: [{ kind: 'task_digest', ref: resultHash }],
  };
  const opening = newChainOpening();
  const binding = chainPrivacy(requestId, opening);
  const encoded = encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'bytes32' }],
    [receiptRequestHash(binding.accountId), binding.resultCommitment(resultHash)],
  );
  const meta: MetaTransaction = {
    txRecord: {
      txId: 0n,
      releaseTime: BigInt(Math.floor(Date.now() / 1000) + 60),
      status: 1,
      message: zeroHash,
      resultHash: zeroHash,
      params: {
        requester: executor.address,
        target: signerConfig.receipt as Hex,
        value: 0n,
        gasLimit: 5000000n,
        operationType: keccak256(toHex('LEASH_RECEIPT')),
        executionSelector: RECEIPT_SELECTOR,
        executionParams: encoded,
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
      // Pinned SDK requestAndApproveExecution selector; runtime independently checks it.
      handlerSelector: '0xde0df793',
      action: 3,
      deadline: BigInt(Math.floor(Date.now() / 1000) + 240),
      maxGasPrice: signerConfig.maxGasPrice,
      signer: executor.address,
    },
    message: zeroHash,
    signature: '0x',
    data: (RECEIPT_SELECTOR + encoded.slice(2)) as Hex,
  };
  return { requestId, opening, account, executor, resultHash, outcome, meta };
}

function signingFixture() {
  const f = fixture();
  f.meta.message = hashTypedData(buildMetaTxTypedData(f.meta, f.account, 11155111, '1.1.0'));
  return {
    ...f,
    check: vi.fn(async () => undefined),
    currentProof: vi.fn(async () => f.outcome),
    signWallet: vi.fn((meta: MetaTransaction, version: string) =>
      f.executor.signTypedData(buildMetaTxTypedData(meta, f.account, 11155111, version)),
    ),
  };
}

async function withRuntime(run: (origin: string) => Promise<void>, receiptEnabled = true) {
  const options = {
    origin: 'http://127.0.0.1',
    seed: signerConfig.seed,
    secret: signerConfig.secret,
    ...(receiptEnabled
      ? {
          executorSeed: signerConfig.executorSeed,
          receipt: signerConfig.receipt,
          maxGasPrice: signerConfig.maxGasPrice,
        }
      : {}),
  };
  const server = createRuntime(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  options.origin += ':' + (server.address() as AddressInfo).port;
  try {
    await run(options.origin);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('explicit receipt signer authority', () => {
  it.each([undefined, '', 'automatic', 'Wallet'])(
    'rejects an absent or unsupported mode (%s), even with research configured',
    (mode) => {
      expect(() =>
        receiptSignerConfig({
          ...(mode === undefined ? {} : { LEASH_RECEIPT_SIGNER: mode }),
          LEASH_RUNTIME_URL: 'https://research.example',
          LEASH_RUNTIME_SECRET: signerConfig.secret,
        }),
      ).toThrow('Set LEASH_RECEIPT_SIGNER explicitly');
    },
  );

  it.each([
    {},
    { LEASH_RUNTIME_URL: 'https://research.example' },
    { LEASH_RUNTIME_URL: 'https://research.example', LEASH_RUNTIME_SECRET: 'short' },
    {
      LEASH_RUNTIME_URL: 'https://research.example/path',
      LEASH_RUNTIME_SECRET: signerConfig.secret,
    },
  ])('rejects incomplete or invalid isolated-runtime settings', (env) => {
    expect(() => receiptSignerConfig({ ...env, LEASH_RECEIPT_SIGNER: 'runtime' })).toThrow(
      'Runtime receipt signing requires a trusted runtime origin and secret',
    );
  });

  it('uses only the reviewed executor wallet when a hosted researcher is configured', async () => {
    const f = signingFixture();
    const fetcher = vi.fn(async () => {
      throw new Error('A wallet receipt must not call the hosted researcher');
    });
    vi.stubGlobal('fetch', fetcher);
    const sign = createReceiptSigner({
      ...f,
      config: receiptSignerConfig({
        LEASH_RECEIPT_SIGNER: 'wallet',
        LEASH_RUNTIME_URL: 'https://research.example',
        LEASH_RUNTIME_SECRET: signerConfig.secret,
      }),
      endpoint: 'https://research.example/agents/' + f.requestId,
    });
    const signature = await sign(f.meta, '1.1.0');
    expect(
      await recoverTypedDataAddress({
        ...buildMetaTxTypedData(f.meta, f.account, 11155111, '1.1.0'),
        signature,
      }),
    ).toBe(f.executor.address);
    expect(f.signWallet).toHaveBeenCalledOnce();
    expect(f.currentProof).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(f.check).toHaveBeenCalledTimes(2);
  });

  it('signs through the isolated runtime over HTTP and never uses the wallet executor', async () => {
    await withRuntime(async (origin) => {
      const f = signingFixture();
      const sign = createReceiptSigner({
        ...f,
        config: receiptSignerConfig({
          LEASH_RECEIPT_SIGNER: 'runtime',
          LEASH_RUNTIME_URL: origin,
          LEASH_RUNTIME_SECRET: signerConfig.secret,
        }),
        endpoint: origin + '/agents/' + f.requestId,
      });
      const signature = await sign(f.meta, '1.1.0');
      expect(
        await recoverTypedDataAddress({
          ...buildMetaTxTypedData(f.meta, f.account, 11155111, '1.1.0'),
          signature,
        }),
      ).toBe(f.executor.address);
      expect(f.signWallet).not.toHaveBeenCalled();
      expect(f.check).toHaveBeenCalledTimes(2);
    });
  });

  it('refuses runtime signing against a researcher without receipt keys; no wallet fallback', async () => {
    await withRuntime(async (origin) => {
      const f = signingFixture();
      const sign = createReceiptSigner({
        ...f,
        config: { mode: 'runtime', origin, secret: signerConfig.secret },
        endpoint: origin + '/agents/' + f.requestId,
      });
      await expect(sign(f.meta, '1.1.0')).rejects.toThrow('Dependency unavailable');
      expect(f.signWallet).not.toHaveBeenCalled();
    }, false);
  });

  it('refuses a substituted endpoint before sending a runtime job credential', async () => {
    const f = signingFixture();
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    expect(() =>
      createReceiptSigner({
        ...f,
        config: { mode: 'runtime', origin: 'https://trusted.example', secret: signerConfig.secret },
        endpoint: 'https://substituted.example/agents/' + f.requestId,
      }),
    ).toThrow('Managed runtime endpoint required');
    expect(fetcher).not.toHaveBeenCalled();
    expect(f.signWallet).not.toHaveBeenCalled();
  });

  it.each(['wallet', 'runtime'] as const)(
    'rechecks current approval before and after %s signing',
    async (mode) => {
      await withRuntime(async (origin) => {
        const f = signingFixture();
        const check = vi.fn(async (): Promise<void> => {
          throw new Error('Approval withdrawn');
        });
        const input = {
          ...f,
          check,
          config: mode === 'wallet' ? { mode } : { mode, origin, secret: signerConfig.secret },
          endpoint: origin + '/agents/' + f.requestId,
        };
        const sign = createReceiptSigner(input);
        await expect(sign(f.meta, '1.1.0')).rejects.toThrow('Approval withdrawn');
        expect(f.signWallet).not.toHaveBeenCalled();
        expect(f.currentProof).not.toHaveBeenCalled();
        check.mockResolvedValueOnce(undefined);
        await expect(sign(f.meta, '1.1.0')).rejects.toThrow('Approval withdrawn');
        expect(f.signWallet).toHaveBeenCalledTimes(mode === 'wallet' ? 1 : 0);
      });
    },
  );

  it('refuses a changed research digest before requesting a runtime signature', async () => {
    const f = signingFixture();
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    f.outcome.evidence = [{ kind: 'task_digest', ref: '0x' + '1'.repeat(64) }];
    const sign = createReceiptSigner({
      ...f,
      config: { mode: 'runtime', origin: 'https://trusted.example', secret: signerConfig.secret },
      endpoint: 'https://trusted.example/agents/' + f.requestId,
    });
    await expect(sign(f.meta, '1.1.0')).rejects.toThrow('Current research proof required');
    expect(fetcher).not.toHaveBeenCalled();
    expect(f.signWallet).not.toHaveBeenCalled();
  });
});
