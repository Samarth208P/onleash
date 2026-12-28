import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { addressSchema, distinctAddresses } from '@leash/shared';
import {
  encodeDeployData,
  encodeFunctionData,
  getContractAddress,
  isAddressEqual,
  keccak256,
  parseTransaction,
  recoverTransactionAddress,
  toHex,
} from 'viem';
import {
  ONLEASH_SEPOLIA as parent,
  ensOperationalAbi,
  isolatedResolverDeployment,
  verifyOnleashRequestResolver,
  verifyOnleashParent,
} from '../dist/index.js';

export const BOOTSTRAP_MAX_OUTFLOW = 184363968000000000n;
const MAX_FEE = 2000000000n;
const integer = (value) => {
  assert.match(String(value), /^(0|[1-9][0-9]*)$/);
  return BigInt(value);
};
export const bootstrapPlanHash = (plan) => keccak256(toHex(JSON.stringify(plan)));

/** Treat the proposal as untrusted input; reconstruct every allowed transaction from reviewed source. */
export function validateBootstrapPlan({
  plan,
  requestId,
  expectedHash,
  manifest,
  artifact,
  source,
  reviewed,
}) {
  assert.match(requestId, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.notEqual(requestId, '00000000-0000-4000-8000-000000000001');
  assert.equal(plan.request_id, requestId);
  assert.equal(bootstrapPlanHash(plan), expectedHash);
  assert.equal(plan.status, 'proposal_only_no_signatures_no_broadcast');
  assert.equal(plan.chain_id, 11155111);
  assert.deepEqual(plan.blockers, []);
  assert.equal(manifest.chainId, 11155111);
  assert(isAddressEqual(addressSchema.parse(manifest.parentAdministrator), parent.owner));
  assert.deepEqual(plan.roles, manifest.roles);
  assert.deepEqual(manifest.roles, reviewed.roles);
  assert.equal(Object.keys(plan.roles).length, 7);
  assert(
    distinctAddresses([
      parent.owner,
      ...Object.values(plan.roles),
      plan.receipt.predicted_address,
      plan.resolver.address,
    ]),
  );
  assert.equal(plan.parent_nonce_at_block, plan.parent_pending_nonce);
  assert(Number.isSafeInteger(plan.parent_nonce_at_block) && plan.parent_nonce_at_block >= 0);
  const normalizedSource = source.replace(/\r\n/g, '\n');
  assert.equal(
    keccak256(toHex(normalizedSource)),
    artifact.metadata.sources['src/ResearchReceipt.sol'].keccak256,
  );
  assert.equal(
    createHash('sha256').update(normalizedSource).digest('hex'),
    reviewed.receipt.source_sha256,
  );
  assert.equal(keccak256(artifact.bytecode.object), reviewed.receipt.creation_bytecode_keccak256);
  assert.equal(plan.receipt.source_sha256, reviewed.receipt.source_sha256);
  assert.equal(
    plan.receipt.creation_bytecode_keccak256,
    reviewed.receipt.creation_bytecode_keccak256,
  );
  const receipt = getContractAddress({
    from: parent.owner,
    nonce: BigInt(plan.parent_nonce_at_block),
  });
  assert(isAddressEqual(receipt, plan.receipt.predicted_address));
  assert(isAddressEqual(plan.receipt.organizer, plan.roles.receiptOrganizer));
  const isolated = isolatedResolverDeployment(requestId, plan.roles.recordWriter);
  assert(isAddressEqual(plan.resolver.address, isolated.resolver));
  const expected = [
    {
      step: 'deploy_receipt',
      to: null,
      data: encodeDeployData({
        abi: artifact.abi,
        bytecode: artifact.bytecode.object,
        args: [plan.roles.receiptOrganizer],
      }),
      value: 0n,
    },
    { step: 'deploy_request_resolver', to: parent.factory, data: isolated.data, value: 0n },
    {
      step: 'grant_issuer_registration_only',
      to: parent.parentRegistry,
      data: encodeFunctionData({
        abi: ensOperationalAbi,
        functionName: 'grantRootRoles',
        args: [1n, plan.roles.issuer],
      }),
      value: 0n,
    },
    ...['operator', 'issuer', 'recordWriter', 'broadcaster', 'receiptOrganizer'].map((role) => ({
      step: 'fund_' + role,
      to: plan.roles[role],
      data: '0x',
      value: integer(reviewed.transactions.find((tx) => tx.step === 'fund_' + role).value),
    })),
  ];
  assert.equal(plan.transactions.length, expected.length);
  let maximum = 0n;
  for (const [index, tx] of plan.transactions.entries()) {
    const allowed = expected[index];
    const ceiling = reviewed.transactions.find((item) => item.step === allowed.step);
    assert.equal(tx.step, allowed.step);
    assert(isAddressEqual(tx.from, parent.owner));
    assert.equal(tx.to?.toLowerCase() ?? null, allowed.to?.toLowerCase() ?? null);
    assert.equal(tx.data.toLowerCase(), allowed.data.toLowerCase());
    assert.equal(tx.chain_id, 11155111);
    assert.equal(tx.nonce, plan.parent_nonce_at_block + index);
    const value = integer(tx.value),
      gas = integer(tx.proposed_gas_limit),
      fee = integer(tx.max_fee_per_gas_wei);
    assert(value <= allowed.value && (allowed.value > 0n || value === 0n));
    assert(gas > 0n && gas <= integer(ceiling.proposed_gas_limit));
    assert(fee > 0n && fee <= MAX_FEE);
    assert.equal(integer(tx.maximum_fee_wei), gas * fee);
    maximum += value + gas * fee;
  }
  assert.equal(integer(plan.maximum_parent_outflow_wei), maximum);
  assert(maximum <= BOOTSTRAP_MAX_OUTFLOW);
  let expectedRuntime = artifact.deployedBytecode.object.toLowerCase();
  assert.equal(Object.keys(artifact.deployedBytecode.immutableReferences).length, 1);
  for (const slot of Object.values(artifact.deployedBytecode.immutableReferences)[0]) {
    assert.equal(slot.length, 32);
    const offset = 2 + slot.start * 2;
    expectedRuntime =
      expectedRuntime.slice(0, offset) +
      plan.roles.receiptOrganizer.slice(2).toLowerCase().padStart(64, '0') +
      expectedRuntime.slice(offset + 64);
  }
  assert.equal(keccak256(expectedRuntime), plan.receipt.expected_runtime_keccak256);
  return { plan, hash: expectedHash, maximum, expectedRuntime };
}

export async function validateBootstrapSignature(serialized, tx) {
  const signed = parseTransaction(serialized);
  assert.equal(signed.type, 'eip1559');
  assert.equal(signed.chainId, 11155111);
  assert.equal(signed.nonce, tx.nonce);
  assert.equal(signed.to?.toLowerCase() ?? null, tx.to?.toLowerCase() ?? null);
  assert.equal((signed.data ?? '0x').toLowerCase(), tx.data.toLowerCase());
  assert.equal(signed.value ?? 0n, integer(tx.value));
  assert.equal(signed.gas, integer(tx.proposed_gas_limit));
  assert.equal(signed.maxFeePerGas, integer(tx.max_fee_per_gas_wei));
  assert((signed.maxPriorityFeePerGas ?? 0n) <= signed.maxFeePerGas);
  assert.equal(signed.accessList?.length ?? 0, 0);
  assert(
    isAddressEqual(await recoverTransactionAddress({ serializedTransaction: serialized }), tx.from),
  );
}

async function writeDurable(path, value) {
  const file = await open(path, 'wx', 0o600);
  try {
    await file.writeFile(JSON.stringify(value) + '\n');
    await file.sync();
  } finally {
    await file.close();
  }
}

/** No private key is persisted. A crash preserves the exact signed bytes for reconciliation/replay. */
export async function applyValidatedBootstrap({
  validated,
  client,
  account,
  journalDirectory,
  lockDirectory = journalDirectory,
  broadcast,
  beforeStart,
  beforeSign,
  afterStep,
  onProgress = () => {},
}) {
  assert.equal(broadcast, true);
  const { plan, hash } = validated;
  assert.equal(await client.getChainId(), 11155111);
  assert(isAddressEqual(account.address, plan.transactions[0].from));
  await mkdir(journalDirectory, { recursive: true, mode: 0o700 });
  await mkdir(lockDirectory, { recursive: true, mode: 0o700 });
  const lockPath = join(lockDirectory, `11155111-${account.address.toLowerCase()}.lock`);
  const lock = await open(lockPath, 'wx', 0o600);
  try {
    await lock.writeFile(
      JSON.stringify({ pid: process.pid, plan_hash: hash, created_at: new Date().toISOString() }),
    );
    await lock.sync();
    const planPath = join(journalDirectory, 'plan.json');
    let recorded;
    try {
      recorded = JSON.parse(await readFile(planPath, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (recorded) assert.equal(recorded.hash, hash);
    else {
      assert(
        Date.now() - Date.parse(plan.observed_at) >= 0 &&
          Date.now() - Date.parse(plan.observed_at) < 1800000,
      );
      assert.equal(
        (await client.getBlock({ blockNumber: BigInt(plan.block_number) })).hash,
        plan.block_hash,
      );
      assert.equal(
        await client.getTransactionCount({ address: account.address, blockTag: 'pending' }),
        plan.parent_nonce_at_block,
      );
      await beforeStart?.(validated);
      await writeDurable(planPath, { hash, plan });
    }
    const completed = [];
    for (const [index, tx] of plan.transactions.entries()) {
      assert.equal(await client.getChainId(), 11155111);
      const entryPath = join(journalDirectory, String(index).padStart(2, '0') + '.signed.json');
      let entry;
      try {
        entry = JSON.parse(await readFile(entryPath, 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (entry) {
        assert.equal(entry.plan_hash, hash);
        assert.equal(entry.transaction_hash, keccak256(entry.serialized));
        await validateBootstrapSignature(entry.serialized, tx);
      } else {
        const [nonce, pending, balance, block] = await Promise.all([
          client.getTransactionCount({ address: account.address }),
          client.getTransactionCount({ address: account.address, blockTag: 'pending' }),
          client.getBalance({ address: account.address }),
          client.getBlock(),
        ]);
        assert.equal(nonce, tx.nonce);
        assert.equal(pending, tx.nonce);
        assert(
          balance >=
            plan.transactions
              .slice(index)
              .reduce((sum, item) => sum + integer(item.value) + integer(item.maximum_fee_wei), 0n),
        );
        const cap = integer(tx.max_fee_per_gas_wei);
        assert((block.baseFeePerGas ?? 0n) < cap);
        const estimate = await client.estimateGas({
          account: account.address,
          ...(tx.to ? { to: tx.to } : {}),
          data: tx.data,
          value: integer(tx.value),
        });
        assert(estimate <= integer(tx.proposed_gas_limit));
        const priority = await client.estimateMaxPriorityFeePerGas();
        const headroom = cap - (block.baseFeePerGas ?? 0n);
        const maxPriorityFeePerGas = [priority, 1000000000n, headroom].reduce((a, b) =>
          a < b ? a : b,
        );
        await beforeSign?.(tx, validated);
        const serialized = await account.signTransaction({
          chainId: 11155111,
          type: 'eip1559',
          nonce: tx.nonce,
          ...(tx.to ? { to: tx.to } : {}),
          data: tx.data,
          value: integer(tx.value),
          gas: integer(tx.proposed_gas_limit),
          maxFeePerGas: cap,
          maxPriorityFeePerGas,
        });
        await validateBootstrapSignature(serialized, tx);
        entry = { plan_hash: hash, transaction_hash: keccak256(serialized), serialized };
        await writeDurable(entryPath, entry);
        onProgress({
          status: 'signed_transaction_journaled',
          step: tx.step,
          transaction_hash: entry.transaction_hash,
        });
      }
      let receipt = await client
        .getTransactionReceipt({ hash: entry.transaction_hash })
        .catch(() => undefined);
      if (!receipt) {
        const pending = await client.getTransactionCount({
          address: account.address,
          blockTag: 'pending',
        });
        const known = await client
          .getTransaction({ hash: entry.transaction_hash })
          .catch(() => undefined);
        assert(pending === tx.nonce || known, 'Nonce changed outside this bootstrap');
        if (!known) {
          const sent = await client.sendRawTransaction({ serializedTransaction: entry.serialized });
          assert.equal(sent, entry.transaction_hash);
        }
        receipt = await client.waitForTransactionReceipt({
          hash: entry.transaction_hash,
          confirmations: 2,
          timeout: 120000,
        });
      } else {
        receipt = await client.waitForTransactionReceipt({
          hash: entry.transaction_hash,
          confirmations: 2,
          timeout: 120000,
        });
      }
      // viem may follow replacements; only the exact durable signed transaction is authorized.
      assert.equal(
        receipt.transactionHash,
        entry.transaction_hash,
        'Bootstrap transaction replaced',
      );
      assert.equal(receipt.status, 'success', 'Mined bootstrap revert requires reconciliation');
      const mined = await client.getTransaction({ hash: entry.transaction_hash });
      const signed = parseTransaction(entry.serialized);
      assert.equal(mined.hash, entry.transaction_hash);
      assert.equal(mined.blockHash, receipt.blockHash);
      assert.equal(mined.blockNumber, receipt.blockNumber);
      assert.equal(mined.type, 'eip1559');
      assert.equal(mined.chainId, 11155111);
      assert(isAddressEqual(mined.from, tx.from));
      assert.equal(mined.nonce, tx.nonce);
      assert.equal(mined.to?.toLowerCase() ?? null, tx.to?.toLowerCase() ?? null);
      assert.equal(mined.input.toLowerCase(), tx.data.toLowerCase());
      assert.equal(mined.value, integer(tx.value));
      assert.equal(mined.gas, signed.gas);
      assert.equal(mined.maxFeePerGas, signed.maxFeePerGas);
      assert.equal(mined.maxPriorityFeePerGas, signed.maxPriorityFeePerGas);
      assert.equal(mined.accessList?.length ?? 0, 0);
      assert(receipt.gasUsed <= signed.gas);
      assert(receipt.effectiveGasPrice <= signed.maxFeePerGas);
      await afterStep(tx, receipt, validated);
      completed.push({
        step: tx.step,
        transaction_hash: entry.transaction_hash,
        block_number: receipt.blockNumber.toString(),
      });
      onProgress(completed.at(-1));
    }
    return { status: 'bootstrap_mined_and_verified', plan_hash: hash, transactions: completed };
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

export async function verifyBootstrapStep(client, tx, receipt, validated) {
  const { plan, expectedRuntime } = validated;
  if (tx.step === 'deploy_receipt') {
    assert(isAddressEqual(receipt.contractAddress, plan.receipt.predicted_address));
    assert.equal(
      (await client.getCode({ address: plan.receipt.predicted_address })).toLowerCase(),
      expectedRuntime,
    );
  } else if (tx.step === 'deploy_request_resolver') {
    assert.equal(
      (await verifyOnleashRequestResolver(client, plan.request_id, plan.roles.recordWriter)).result,
      'verified',
    );
  } else if (tx.step === 'grant_issuer_registration_only') {
    assert.equal(
      await client.readContract({
        address: parent.parentRegistry,
        abi: ensOperationalAbi,
        functionName: 'roles',
        args: [0n, plan.roles.issuer],
      }),
      1n,
    );
  }
}

export async function verifyBootstrapInitialState(client, { plan }) {
  assert.equal((await verifyOnleashParent(client)).result, 'verified');
  const [receiptCode, resolverCode, logic, issuerRoles, writerRoles] = await Promise.all([
    client.getCode({ address: plan.receipt.predicted_address }),
    client.getCode({ address: plan.resolver.address }),
    client.readContract({
      address: parent.factory,
      abi: ensOperationalAbi,
      functionName: 'proxyLogic',
    }),
    client.readContract({
      address: parent.parentRegistry,
      abi: ensOperationalAbi,
      functionName: 'roles',
      args: [0n, plan.roles.issuer],
    }),
    client.readContract({
      address: parent.resolver,
      abi: ensOperationalAbi,
      functionName: 'roles',
      args: [0n, plan.roles.recordWriter],
    }),
  ]);
  assert(!receiptCode || receiptCode === '0x');
  assert(!resolverCode || resolverCode === '0x');
  assert(isAddressEqual(logic, parent.proxyLogic));
  assert(issuerRoles === 0n || issuerRoles === 1n);
  assert.equal(writerRoles, 0n);
}

export async function verifyBootstrapLiveAuthority(client) {
  const [parentState, logic] = await Promise.all([
    verifyOnleashParent(client),
    client.readContract({
      address: parent.factory,
      abi: ensOperationalAbi,
      functionName: 'proxyLogic',
    }),
  ]);
  assert.equal(parentState.result, 'verified');
  assert(isAddressEqual(logic, parent.proxyLogic));
}
