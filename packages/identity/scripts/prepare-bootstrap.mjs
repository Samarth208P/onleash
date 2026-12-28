/** Public read-only preparation. Never imports a wallet, opens key files, or broadcasts. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { addressSchema, distinctAddresses } from '@leash/shared';
import {
  decodeFunctionData,
  encodeDeployData,
  encodeFunctionData,
  getAddress,
  getContractAddress,
  keccak256,
  toHex,
} from 'viem';
import {
  createIdentityClient,
  ONLEASH_SEPOLIA as parent,
  ensOperationalAbi,
  isolatedResolverDeployment,
  verifyOnleashParent,
} from '../dist/index.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const [requestId, output, ...extra] = process.argv.slice(2);
if (!requestId || !output || extra.length)
  throw Error('Usage: prepare-bootstrap.mjs <opaque-resolver-reference> <private-output.json>');

try {
  const manifest = JSON.parse(
    await readFile(resolve(root, 'docs/deployments/onleash-operations-proposed.json'), 'utf8'),
  );
  assert.equal(manifest.chainId, 11155111);
  assert.equal(
    getAddress(addressSchema.parse(manifest.parentAdministrator)),
    getAddress(parent.owner),
  );
  const roles = Object.fromEntries(
    [
      'operator',
      'issuer',
      'recordWriter',
      'executor',
      'broadcaster',
      'recovery',
      'receiptOrganizer',
    ].map((role) => [role, getAddress(addressSchema.parse(manifest.roles[role]))]),
  );
  assert(distinctAddresses([parent.owner, ...Object.values(roles)]));
  const resolver = isolatedResolverDeployment(requestId, roles.recordWriter);
  const client = createIdentityClient(
    process.env.LEASH_SEPOLIA_RPC_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com',
  );
  assert.equal(await client.getChainId(), 11155111);
  const block = await client.getBlock();
  assert(block.number !== null && block.hash);
  assert.equal((await verifyOnleashParent(client, block.number)).result, 'verified');
  const at = { blockNumber: block.number };
  const readRoles = (address, who) =>
    client.readContract({
      address,
      abi: ensOperationalAbi,
      functionName: 'roles',
      args: [0n, who],
      ...at,
    });
  const [
    logic,
    issuerRoles,
    writerParentRoles,
    latestNonce,
    pendingNonce,
    parentBalance,
    balances,
    resolverCode,
  ] = await Promise.all([
    client.readContract({
      address: parent.factory,
      abi: ensOperationalAbi,
      functionName: 'proxyLogic',
      ...at,
    }),
    readRoles(parent.parentRegistry, roles.issuer),
    readRoles(parent.resolver, roles.recordWriter),
    client.getTransactionCount({ address: parent.owner, ...at }),
    client.getTransactionCount({ address: parent.owner, blockTag: 'pending' }),
    client.getBalance({ address: parent.owner, ...at }),
    Promise.all(
      Object.entries(roles).map(async ([role, address]) => ({
        role,
        address,
        balance_wei: await client.getBalance({ address, ...at }),
      })),
    ),
    client.getCode({ address: resolver.resolver, ...at }),
  ]);
  assert.equal(getAddress(logic), getAddress(parent.proxyLogic));
  const artifact = JSON.parse(
    await readFile(resolve(root, 'contracts/out/ResearchReceipt.sol/ResearchReceipt.json'), 'utf8'),
  );
  const source = await readFile(resolve(root, 'contracts/src/ResearchReceipt.sol'), 'utf8');
  assert.equal(
    keccak256(toHex(source.replace(/\r\n/g, '\n'))),
    artifact.metadata.sources['src/ResearchReceipt.sol'].keccak256,
  );
  assert.match(artifact.bytecode.object, /^0x[0-9a-fA-F]+$/);
  const receiptData = encodeDeployData({
    abi: artifact.abi,
    bytecode: artifact.bytecode.object,
    args: [roles.receiptOrganizer],
  });
  const receipt = getContractAddress({ from: parent.owner, nonce: BigInt(latestNonce) });
  assert(distinctAddresses([parent.owner, ...Object.values(roles), receipt, resolver.resolver]));
  const immutableValue = roles.receiptOrganizer.slice(2).toLowerCase().padStart(64, '0');
  let expectedRuntime = artifact.deployedBytecode.object.toLowerCase();
  assert.equal(Object.keys(artifact.deployedBytecode.immutableReferences).length, 1);
  for (const slot of Object.values(artifact.deployedBytecode.immutableReferences)[0]) {
    assert.equal(slot.length, 32);
    const offset = 2 + slot.start * 2;
    expectedRuntime =
      expectedRuntime.slice(0, offset) + immutableValue + expectedRuntime.slice(offset + 64);
  }
  const maxFeePerGas = BigInt(process.env.LEASH_BOOTSTRAP_MAX_FEE_WEI ?? '2000000000');
  assert(maxFeePerGas > 0n && maxFeePerGas <= 2000000000n);
  const blockers = [];
  if (latestNonce !== pendingNonce)
    blockers.push('Parent has pending transactions; regenerate after they settle.');
  if (issuerRoles !== 0n && issuerRoles !== 1n)
    blockers.push('Issuer has unexpected existing registry roles; review before granting more.');
  if (writerParentRoles !== 0n)
    blockers.push(
      'Writer already holds shared-parent resolver roles; review and remove excessive authority separately.',
    );
  if (resolverCode && resolverCode !== '0x')
    blockers.push(
      'Request resolver already exists; reconcile it instead of redeploying this bootstrap.',
    );
  if (block.baseFeePerGas && block.baseFeePerGas > maxFeePerGas)
    blockers.push('Current base fee exceeds the proposed maximum gas price.');
  const receiptCode = await client.getCode({ address: receipt, ...at });
  if (receiptCode && receiptCode !== '0x')
    blockers.push('Predicted receipt address already has code; regenerate nonce plan.');
  const reserveGas = {
    operator: 10000000n,
    issuer: 2000000n,
    recordWriter: 3000000n,
    broadcaster: 70000000n,
    receiptOrganizer: 2000000n,
  };
  const transactions = [
    {
      step: 'deploy_receipt',
      from: parent.owner,
      to: null,
      data: receiptData,
      value: 0n,
      predicted_contract: receipt,
    },
    {
      step: 'deploy_request_resolver',
      from: parent.owner,
      to: resolver.to,
      data: resolver.data,
      value: 0n,
      predicted_contract: resolver.resolver,
    },
    {
      step: 'grant_issuer_registration_only',
      from: parent.owner,
      to: parent.parentRegistry,
      data: encodeFunctionData({
        abi: ensOperationalAbi,
        functionName: 'grantRootRoles',
        args: [1n, roles.issuer],
      }),
      value: 0n,
    },
  ];
  for (const [role, gasBudget] of Object.entries(reserveGas)) {
    const current = balances.find((b) => b.role === role).balance_wei;
    const deficit = gasBudget * maxFeePerGas - current;
    if (deficit > 0n)
      transactions.push({
        step: 'fund_' + role,
        from: parent.owner,
        to: roles[role],
        data: '0x',
        value: deficit,
      });
  }
  for (const [index, tx] of transactions.entries()) {
    tx.nonce = latestNonce + index;
    tx.chain_id = 11155111;
    tx.max_fee_per_gas_wei = maxFeePerGas;
    try {
      const gas = await client.estimateGas({
        account: tx.from,
        ...(tx.to ? { to: tx.to } : {}),
        data: tx.data,
        value: tx.value,
        ...at,
      });
      tx.estimated_gas = gas;
      tx.proposed_gas_limit = (gas * 130n + 99n) / 100n;
      tx.maximum_fee_wei = tx.proposed_gas_limit * maxFeePerGas;
      tx.simulation = 'estimated_at_observed_block_without_state_overrides';
    } catch {
      tx.simulation = 'unavailable_or_reverted';
      blockers.push(`Could not estimate ${tx.step}; no transaction is authorized by this plan.`);
    }
  }
  const constructor = await client.call({ account: parent.owner, data: receiptData, ...at });
  assert.equal(constructor.data?.toLowerCase(), expectedRuntime);
  if (!resolverCode || resolverCode === '0x') {
    const simulated = await client.simulateContract({
      account: parent.owner,
      address: parent.factory,
      abi: ensOperationalAbi,
      functionName: 'deployProxy',
      args: [
        parent.resolverImplementation,
        BigInt(keccak256(toHex(`leash-agent-resolver-v1:${requestId}`))),
        // Decode the already reviewed planner data rather than constructing another initializer.
        decodeFunctionData({ abi: ensOperationalAbi, data: resolver.data }).args[2],
      ],
      ...at,
    });
    assert.equal(getAddress(simulated.result), getAddress(resolver.resolver));
  }
  const maximumOutflow = transactions.reduce(
    (sum, tx) => sum + tx.value + (tx.maximum_fee_wei ?? 0n),
    0n,
  );
  if (maximumOutflow > parentBalance)
    blockers.push('Parent faucet balance is below the proposed maximum outflow.');
  assert.equal((await client.getBlock({ blockNumber: block.number })).hash, block.hash);
  const report = {
    status: 'proposal_only_no_signatures_no_broadcast',
    human_review_status: 'not_recorded',
    qualified_admission_proven: false,
    chain_id: 11155111,
    request_id: requestId,
    request_exists_verified: false,
    regenerate_for_actual_qualification_request: true,
    observed_at: new Date().toISOString(),
    block_number: block.number,
    block_hash: block.hash,
    parent_nonce_at_block: latestNonce,
    parent_pending_nonce: pendingNonce,
    parent_balance_wei: parentBalance,
    roles,
    balances,
    observed_issuer_root_roles: issuerRoles,
    observed_writer_parent_root_roles: writerParentRoles,
    receipt: {
      predicted_address: receipt,
      organizer: roles.receiptOrganizer,
      deployed: false,
      compiler: artifact.metadata.compiler.version,
      source_sha256: createHash('sha256').update(source.replace(/\r\n/g, '\n')).digest('hex'),
      creation_bytecode_keccak256: keccak256(artifact.bytecode.object),
      expected_runtime_keccak256: keccak256(expectedRuntime),
      constructor_simulation: 'matches_compiled_runtime_with_organizer_immutable',
    },
    resolver: {
      address: resolver.resolver,
      deployed: !!resolverCode && resolverCode !== '0x',
      writer_role: 'SET_TEXT (16)',
      administrator_role: 'SET_TEXT_ADMIN only; no upgrade or link authority',
      shared_parent_resolver_unchanged: true,
    },
    maximum_parent_outflow_wei: maximumOutflow,
    transactions,
    blockers,
    required_review: [
      'djay and sam approve custody, exact calldata, role funding and dedicated resolver scope',
      'Regenerate for the actual approved request; confirm nonce, contract bytecode, balances, gas estimate and fee cap immediately before any signing',
      'Deploy receipt and isolated resolver with reviewed wallet; verify factory provenance, organizer and exact runtime bytecode',
      'Use LEASH_RECEIPT_SIGNER=wallet with a reviewed local bridge; preserve separate policy/publication approvals',
      'Run chain complete for the same request, refresh qualification, verify receiver admission and separately record mined policy rejection',
    ],
    limitations: [
      'Funding amounts are conservative ceilings for the existing gas limits, not measured qualification gas usage.',
      'Executor only signs; recovery is standby. Neither requires a funding transfer for this sequence.',
      'Registration-only authority can issue new children anywhere under onleash.eth; it cannot modify existing children. A request-bound on-chain registrar would narrow issuance further.',
      'Writer isolation depends on routing only this request child to its dedicated resolver. Do not reuse it for another tenant.',
      'The pilot writer key is shared across requests and can edit each resolver assigned to it. Separate instances do not establish independent tenant custody.',
      'No DPAPI bundle or private key was opened. Simulations are not public transaction evidence.',
    ],
  };
  await writeFile(
    resolve(output),
    JSON.stringify(report, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n',
    { flag: 'wx' },
  );
  process.stdout.write(
    JSON.stringify({
      output: resolve(output),
      status: report.status,
      block: block.number.toString(),
      blockers,
      maximum_parent_outflow_wei: maximumOutflow.toString(),
    }) + '\n',
  );
} catch {
  process.stderr.write(
    'Bootstrap preparation failed safely. Verify public manifest, current build artifacts, Sepolia RPC and unused output path; no transaction was sent.\n',
  );
  process.exitCode = 1;
}
