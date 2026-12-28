/** Opt-in local EVM smoke. All signer traffic goes to a new loopback Anvil process. */
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { URL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { setInterval, clearInterval } from 'node:timers';
import {
  createPublicClient,
  createWalletClient,
  http,
  toHex,
  parseEther,
  getAddress,
  encodeFunctionData,
  hashTypedData,
  parseAbi,
} from 'viem';
import { sepolia } from 'viem/chains';
import { buildMetaTxTypedData } from '@bloxchain/sdk';
import { basicAccountAbi } from '@bloxchain/sdk/abi/BasicAccount';
import { executorAccount, receiptJson, signRuntimeReceipt } from '../../agent/dist/receipt.js';
import { attest, summarize, taskDigest } from '../../agent/dist/index.js';
import {
  chainPrivacy,
  newChainOpening,
  accountPolicyDigest,
  provisionGovernedAccount,
  configureReceiptPolicy,
  authorizeResearchReceipt,
  submitGovernedReceipt,
  readResearchReceipt,
  revokeResearchReceipt,
  predictGovernedAccount,
  receiptRequestHash,
} from '../dist/index.js';

// Historical fixture only. The canonical Sepolia resolver can move to a new registry.
const historical = process.argv.includes('--historical-identity');
const restore = process.argv.includes('--restore-parent');
const upstreamUrl =
  historical || restore
    ? 'https://sepolia.drpc.org'
    : 'https://ethereum-sepolia-rpc.publicnode.com';
const publicReader = createPublicClient({ chain: sepolia, transport: http(upstreamUrl) });
const forkBlock = restore
  ? 12428016n
  : historical
    ? 12428076n
    : (await publicReader.getBlockNumber()) - 12n;

// Let the OS skip reserved port ranges, especially with Docker Desktop on Windows.
const port = await new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close((error) => (error ? reject(error) : resolve(port)));
  });
});
const server = spawn(
  'anvil',
  [
    '--accounts',
    '8',
    '--mnemonic-random',
    '12',
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--chain-id',
    '11155111',
    '--gas-limit',
    '200000000',
    '--fork-url',
    upstreamUrl,
    '--fork-block-number',
    forkBlock.toString(),
    '--silent',
  ],
  { windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'] },
);
let startupError;
let miner;
server.on('error', (error) => {
  startupError = error;
});
try {
  const transport = http(`http://127.0.0.1:${port}`, { retryCount: 0, timeout: 60_000 });
  const client = createPublicClient({
    chain: sepolia,
    ccipRead: false,
    transport,
    pollingInterval: 100,
    cacheTime: 0,
  });
  let ready = false;
  for (let i = 0; i < 120 && !ready; i++) {
    if (startupError || server.exitCode !== null)
      throw (
        startupError ??
        new Error('Anvil startup failed; verify archive RPC and installed Anvil version')
      );
    await sleep(250);
    ready = await client
      .request({ method: 'web3_clientVersion' })
      .then((v) => v.toLowerCase().includes('anvil'))
      .catch(() => false);
  }
  assert(ready, 'local Anvil did not start');
  if (restore) {
    const { replayParent } = await import('./parent-fork.mjs');
    await replayParent(client, publicReader);
  }
  const wallet = (account) =>
    createWalletClient({ account: account.address, chain: sepolia, transport });
  const actors = (await client.request({ method: 'eth_accounts' }))
    .slice(0, 8)
    .map((address) => ({ address: getAddress(address) }));
  const [operator, executor, broadcaster, recovery, organizer] = actors;
  for (const actor of actors)
    await client.request({
      method: 'anvil_setBalance',
      params: [actor.address, toHex(parseEther('50'))],
    });
  // Ensure strict timestamp checks can run even when the pinned block is old.
  const upstream = await client.getBlock();
  process.stdout.write(`Forked Sepolia block ${upstream.number} (no public writes).\n`);
  await client.request({
    method: 'evm_setNextBlockTimestamp',
    params: [Math.max(Math.floor(Date.now() / 1000), Number(upstream.timestamp) + 1)],
  });
  await client.request({ method: 'evm_mine' });
  if (process.argv.includes('--with-audit')) {
    const { verifyAuditFork } = await import('./audit-fork.mjs');
    await verifyAuditFork(client, wallet(actors[7]));
  }
  if (process.argv.includes('--with-identity'))
    await (
      await import('./publication-fork.mjs')
    ).verifyPublicationFork({
      rpcUrl: `http://127.0.0.1:${port}`,
      actors: actors.map((actor) => wallet(actor)),
    });
  const artifact = JSON.parse(
    await readFile(
      new URL('../../../contracts/out/ResearchReceipt.sol/ResearchReceipt.json', import.meta.url),
      'utf8',
    ),
  );
  const hash = await wallet(organizer).deployContract({
    abi: artifact.abi,
    bytecode: artifact.bytecode.object,
    args: [organizer.address],
  });
  const { contractAddress } = await client.waitForTransactionReceipt({ hash });
  assert(contractAddress);
  const policy = {
    operator: operator.address,
    executor: executor.address,
    broadcaster: broadcaster.address,
    recovery: recovery.address,
    receipt: getAddress(contractAddress),
  };
  if (process.argv.includes('--with-db')) {
    const { verifyGovernanceCommand } =
      await import('../../../apps/api/demo/governance-command.mjs');
    await verifyGovernanceCommand({
      client,
      operator: wallet(operator),
      policy,
      organizer: organizer.address,
      rpcUrl: `http://127.0.0.1:${port}`,
    });
  } else {
    // Continue producing confirmations across retries, including after an identity snapshot reverts.
    miner = setInterval(() => void client.request({ method: 'evm_mine' }).catch(() => {}), 2000);
    const privateId = randomUUID(),
      opening = newChainOpening(),
      binding = chainPrivacy(privateId, opening),
      requestId = binding.accountId,
      account = await predictGovernedAccount(client, requestId, policy.operator);
    const runtimeSeed = randomBytes(32).toString('hex'),
      executorSeed = randomBytes(32).toString('hex');
    const derived = executorAccount(executorSeed, privateId);
    policy.executor = derived.address;
    const proof = attest(
      runtimeSeed,
      {
        request_id: privateId,
        repo: 'Samarth208P/Leash',
        nonce: randomUUID(),
        expires_at: Date.now() + 30000,
        operation: 'repo-summary-v1',
        commit: 'a'.repeat(40),
      },
      summarize(
        'a'.repeat(40),
        '# Local fork fixture\n\nA labeled synthetic report for contract verification.',
      ),
    );
    const resultHash = binding.resultCommitment(taskDigest(proof));
    const journal = new Map();
    const execute = Object.assign(
      async (intent) => {
        const prior = journal.get(intent.operation_id);
        if (prior) {
          assert.deepEqual(intent, prior.intent);
          return prior.hash;
        }
        const sender = actors.find(
          (actor) => actor.address.toLowerCase() === intent.sender.toLowerCase(),
        );
        assert(sender);
        const tx = await wallet(sender).sendTransaction({
          to: intent.to,
          value: intent.value,
          data: intent.data,
          ...(intent.gas ? { gas: intent.gas } : {}),
        });
        const mined = await client.waitForTransactionReceipt({ hash: tx });
        if (mined.status !== 'success') {
          const trace = await client.request({
            method: 'debug_traceTransaction',
            params: [tx, { tracer: 'callTracer' }],
          });
          const errors = [];
          function collect(node) {
            if (node.error)
              errors.push({
                type: node.type,
                error: node.error,
                output: node.output?.slice(0, 74),
                to: node.to,
                gasUsed: node.gasUsed,
              });
            for (const child of node.calls ?? []) collect(child);
          }
          collect(trace);
          throw new Error(
            'Fork action ' +
              intent.operation_id.split(':').slice(1).join(':') +
              ' failed: ' +
              JSON.stringify(errors),
          );
        }
        journal.set(intent.operation_id, { intent, hash: tx });
        await client.request({ method: 'evm_mine' });
        return tx;
      },
      {
        resume: async (id, approval) => {
          const prior = journal.get(id);
          if (!prior) return;
          assert.equal(prior.intent.authorization_digest, approval);
          return prior.intent;
        },
      },
    );
    const common = {
      client,
      policy,
      requestId,
      account,
      execute,
      approvedPolicyDigest: accountPolicyDigest(requestId, policy),
    };
    const sign = (actor) => async (meta, version) => {
      const timestamp = BigInt(Math.floor(Date.now() / 1000));
      assert(meta.params.deadline > timestamp && meta.params.deadline <= timestamp + 300n);
      return wallet(actor).signTypedData(buildMetaTxTypedData(meta, account, 11155111, version));
    };
    const maxGasPrice = 1_000_000_000_000n;
    const tx = await provisionGovernedAccount(common);
    assert.equal(tx.address, account);
    const configured = await configureReceiptPolicy({
      ...common,
      signConfiguration: sign(operator),
      maxGasPrice,
    });
    assert.equal(configured.result, 'verified');
    await authorizeResearchReceipt({
      ...common,
      organizer: organizer.address,
      expiresAt: (await client.getBlock()).timestamp + 3600n,
    });
    let permittedMeta, domainVersion;
    const submit = () =>
      submitGovernedReceipt({
        ...common,
        resultHash,
        maxGasPrice,
        signReceipt: async (meta, version) => {
          permittedMeta = globalThis.structuredClone(meta);
          domainVersion = version;
          return signRuntimeReceipt(
            JSON.parse(
              receiptJson({
                operation: 'sign-receipt',
                chain_opening: opening,
                request_id: privateId,
                nonce: randomUUID(),
                expires_at: Date.now() + 30000,
                version,
                account,
                proof,
                meta,
              }),
            ),
            { seed: runtimeSeed, executorSeed, receipt: contractAddress, maxGasPrice },
          );
        },
      });
    assert.equal((await submit()).result, 'verified');
    // Only on this disposable fork, deliberately bypass the runtime policy to prove the guard
    // independently rejects the same executor's forbidden target. Never expose this via a runtime route.
    const rejectedMeta = globalThis.structuredClone(permittedMeta);
    rejectedMeta.params.nonce += 1n;
    rejectedMeta.txRecord.params.target = operator.address;
    rejectedMeta.message = hashTypedData(
      buildMetaTxTypedData(rejectedMeta, account, 11155111, domainVersion),
    );
    await assert.rejects(() =>
      signRuntimeReceipt(
        JSON.parse(
          receiptJson({
            operation: 'sign-receipt',
            chain_opening: opening,
            request_id: privateId,
            nonce: randomUUID(),
            expires_at: Date.now() + 30000,
            version: domainVersion,
            account,
            proof,
            meta: rejectedMeta,
          }),
        ),
        { seed: runtimeSeed, executorSeed, receipt: contractAddress, maxGasPrice },
      ),
    );
    rejectedMeta.signature = await derived.signTypedData(
      buildMetaTxTypedData(rejectedMeta, account, 11155111, domainVersion),
    );
    const rejection = await wallet(broadcaster).sendTransaction({
      to: account,
      data: encodeFunctionData({
        abi: basicAccountAbi,
        functionName: 'requestAndApproveExecution',
        args: [rejectedMeta],
      }),
      gas: 8000000n,
    });
    assert.equal((await client.waitForTransactionReceipt({ hash: rejection })).status, 'reverted');
    process.stdout.write(
      'Derived runtime executor receipt mined; forbidden target refused by runtime and reverted on the local fork.\n',
    );
    if (process.argv.includes('--with-rejection-proof')) {
      const { proveRejection } = await import('../scripts/prove-rejection.mjs');
      let savedRejection;
      const diagnostic = {
        ...common,
        resultHash,
        maxFeePerGas: 2000000000n,
        wallet: wallet(broadcaster),
        signExecutor: (typed) => derived.signTypedData(typed),
        broadcast: true,
        journal: {
          read: async () => savedRejection,
          save: async (entry) => {
            assert(!savedRejection);
            savedRejection = entry;
          },
        },
      };
      // Revoke during the final wallet review. No diagnostic may be sent under stale authority.
      const beforeRevocationTest = await client.request({ method: 'evm_snapshot' });
      let staleSaved,
        diagnosticSends = 0,
        revokedDuringSigning = false;
      const relay = wallet(broadcaster);
      try {
        await assert.rejects(
          proveRejection({
            ...diagnostic,
            client: {
              ...client,
              sendRawTransaction: async () => {
                diagnosticSends++;
                throw Error('must not broadcast');
              },
            },
            journal: {
              read: async () => staleSaved,
              save: async (entry) => {
                staleSaved = entry;
              },
            },
            wallet: {
              ...relay,
              signTransaction: async (transaction) => {
                const signed = await relay.signTransaction(transaction);
                const revoked = await wallet(organizer).writeContract({
                  address: contractAddress,
                  abi: parseAbi(['function revoke(bytes32)']),
                  functionName: 'revoke',
                  args: [receiptRequestHash(requestId)],
                });
                assert.equal(
                  (await client.waitForTransactionReceipt({ hash: revoked })).status,
                  'success',
                );
                revokedDuringSigning = true;
                return signed;
              },
            },
          }),
        );
        assert.equal(revokedDuringSigning, true);
        assert.equal(diagnosticSends, 0);
      } finally {
        assert(await client.request({ method: 'evm_revert', params: [beforeRevocationTest] }));
      }
      const proof = await proveRejection(diagnostic);
      assert.equal(proof.result, 'verified');
      assert.equal(proof.decoded_error, 'TargetNotWhitelisted');
      assert.equal((await proveRejection(diagnostic)).transaction_hash, proof.transaction_hash);
      process.stdout.write(
        'Passed exact named Bloxchain whitelist rejection before/after mining, same restricted executor, fee cap and durable retry on loopback.\n',
      );
    }
    const count = journal.size;
    assert.equal((await submit()).result, 'verified');
    assert.equal(journal.size, count);
    await revokeResearchReceipt({
      client,
      execute,
      receipt: contractAddress,
      requestId,
      organizer: organizer.address,
    });
    assert.equal(
      (
        await readResearchReceipt({
          client,
          account,
          requestId,
          receipt: contractAddress,
          expectedResultHash: resultHash,
        })
      ).result,
      'failed',
    );
    await assert.rejects(submit, /unavailable/);
    process.stdout.write(
      'Passed: clone, configuration, authorization, restricted receipt, retry and revoked readback on a disposable fork.\n',
    );
  }
} finally {
  clearInterval(miner);
  server.kill();
}
