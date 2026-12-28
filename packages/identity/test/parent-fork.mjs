/** Reproduce the December 28 migration from public calldata on an isolated fork. No keys. */
import assert from 'node:assert/strict';
import { URL } from 'node:url';
import {
  BaseError,
  ContractFunctionRevertedError,
  formatEther,
  isAddressEqual,
  parseAbi,
  toHex,
  zeroAddress,
} from 'viem';
import { packetToBytes } from 'viem/ens';
import receipt from '../../../docs/deployments/onleash-sepolia-2026-12-28.json' with { type: 'json' };
import {
  ONLEASH_SEPOLIA as parent,
  ensOperationalAbi,
  ensRegistryAbi,
  ensResolverAbi,
} from '../dist/index.js';

export async function replayParent(local, archive) {
  assert.equal(new URL(local.transport.url).hostname, '127.0.0.1');
  assert.match(await local.request({ method: 'web3_clientVersion' }), /anvil/i);
  assert.equal(await local.getChainId(), 11155111);
  assert.equal(await local.getBlockNumber(), 12428016n);
  assert.equal(receipt.transactions.register.hash, parent.registrationTransaction);
  assert.equal(receipt.owner, parent.owner);
  const allowance = () =>
    local.readContract({
      address: receipt.paymentToken,
      abi: parseAbi(['function allowance(address,address) view returns(uint256)']),
      functionName: 'allowance',
      args: [parent.owner, receipt.registrar],
    });
  const targets = {
    resolver: parent.factory,
    subregistry: parent.factory,
    commit: receipt.registrar,
    mint: receipt.paymentToken,
    approve: receipt.paymentToken,
    register: receipt.registrar,
    grantIssuer: parent.parentRegistry,
  };
  let fees = 0n;
  await local.request({ method: 'anvil_impersonateAccount', params: [parent.owner] });
  try {
    for (const [step, to] of Object.entries(targets)) {
      const record = receipt.transactions[step];
      const [tx, mined] = await Promise.all([
        archive.getTransaction({ hash: record.hash }),
        archive.getTransactionReceipt({ hash: record.hash }),
      ]);
      assert.equal(tx.chainId, 11155111);
      assert.equal(tx.value, 0n);
      assert(isAddressEqual(tx.from, parent.owner) && isAddressEqual(tx.to, to));
      assert.equal(mined.status, 'success');
      assert.equal(mined.blockNumber, BigInt(record.block));
      assert.equal(mined.gasUsed, BigInt(record.gasUsed));
      assert.equal(mined.effectiveGasPrice, BigInt(record.gasPriceWei));
      fees += mined.gasUsed * mined.effectiveGasPrice;
      const block = await archive.getBlock({ blockHash: mined.blockHash });
      // Preserve the registrar's minimum commitment age and the exact expiry.
      await local.request({
        method: 'evm_setNextBlockTimestamp',
        params: [Number(block.timestamp)],
      });
      const hash = await local.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: parent.owner,
            to,
            data: tx.input,
            value: '0x0',
            gas: toHex(tx.gas),
            nonce: toHex(tx.nonce),
          },
        ],
      });
      assert.equal((await local.waitForTransactionReceipt({ hash })).status, 'success', step);
      if (step === 'approve') assert.equal(await allowance(), 27500072n);
    }
  } finally {
    await local.request({ method: 'anvil_stopImpersonatingAccount', params: [parent.owner] });
  }
  assert.equal(formatEther(fees), receipt.feesSepoliaETH);
  assert.equal(await allowance(), 0n);
  assert.equal(
    await local.getEnsAddress({
      name: parent.parentName,
      universalResolverAddress: parent.universalResolver,
    }),
    parent.owner,
  );
  for (const address of [parent.resolver, parent.parentRegistry]) {
    const all = BigInt('0x' + '1'.repeat(64));
    const grant = address === parent.parentRegistry ? 1n : 0n;
    for (const [functionName, args, expected] of [
      ['roles', [0n, parent.owner], all],
      ['roles', [0n, receipt.issuer], grant],
      ['roleCount', [0n], all + grant],
    ])
      assert.equal(
        await local.readContract({ address, abi: ensOperationalAbi, functionName, args }),
        expected,
      );
  }
  const errors = parseAbi([
    'error EACCannotGrantRoles(uint256,uint256,address)',
    'error EACCannotRevokeRoles(uint256,uint256,address)',
    'error EACUnauthorizedAccountRoles(uint256,uint256,address)',
  ]);
  const simulate = (address, abi, functionName, args) =>
    local.simulateContract({
      address,
      abi: [...abi, ...errors],
      functionName,
      args,
      account: receipt.issuer,
    });
  const denied = (expected) => (error) => {
    assert(error instanceof BaseError);
    const revert = error.walk((cause) => cause instanceof ContractFunctionRevertedError);
    assert.equal(revert.data?.errorName, expected);
    return true;
  };
  const expiry = (await local.getBlock()).timestamp + 3600n;
  await simulate(parent.parentRegistry, ensRegistryAbi, 'register', [
    'proof-00000000000040008000000000000001',
    parent.owner,
    zeroAddress,
    parent.resolver,
    0n,
    expiry,
  ]);
  await assert.rejects(
    simulate(parent.parentRegistry, ensOperationalAbi, 'grantRootRoles', [
      1n << 128n,
      receipt.issuer,
    ]),
    denied('EACCannotGrantRoles'),
  );
  await assert.rejects(
    simulate(parent.parentRegistry, ensOperationalAbi, 'revokeRootRoles', [1n, parent.owner]),
    denied('EACCannotRevokeRoles'),
  );
  await assert.rejects(
    simulate(parent.resolver, ensResolverAbi, 'setText', [
      toHex(packetToBytes(parent.parentName)),
      'description',
      'local test',
    ]),
    denied('EACUnauthorizedAccountRoles'),
  );
}
