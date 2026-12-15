import official from '@bloxchain/contracts/official-deployed-addresses.json' with { type: 'json' };
import {
  BasicFactory,
  GuardController,
  TxAction,
  TxStatus,
  GuardConfigActionType,
  RoleConfigActionType,
  GUARD_CONTROLLER_FUNCTION_SELECTORS as guardSelectors,
  RUNTIME_RBAC_FUNCTION_SELECTORS as roleSelectors,
  resolveOfficialNetwork,
  assertNetworkIsOfficial,
  getOfficialBasicMint,
  getOfficialAddress,
  basicFactorySendGasLimit,
  encodeRegisterFunction,
  encodeAddTargetToWhitelist,
  encodeCreateRole,
  encodeAddWallet,
  encodeAddFunctionToRole,
  guardConfigBatchExecutionParams,
  roleConfigBatchExecutionParams,
  metaTxDeadlineFor,
  assertInnerSuccess,
  readInnerOutcomes,
  type OfficialAddressesFile,
  type MetaTransaction,
  type RoleConfigAction,
} from '@bloxchain/sdk';
import { basicFactoryAbi } from '@bloxchain/sdk/abi/BasicFactory';
import { basicAccountAbi } from '@bloxchain/sdk/abi/BasicAccount';
import {
  encodeFunctionData,
  getAddress,
  getContract,
  parseAbi,
  isAddressEqual,
  keccak256,
  toFunctionSelector,
  toHex,
  zeroAddress,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { sepolia } from 'viem/chains';
import type { CheckOutcome } from '@onleash/shared';
import {
  confirmIntent,
  SEPOLIA_CHAIN_ID,
  type TransactionExecutor,
  type TransactionIntent,
} from './chain.js';

export const RECEIPT_SIGNATURE = 'submitReceipt(bytes32,bytes32)';
export const RECEIPT_SELECTOR = toFunctionSelector(RECEIPT_SIGNATURE);
export const EXECUTOR_ROLE = keccak256(toHex('LEASH_RESEARCH_EXECUTOR'));
export const RECEIPT_BROADCASTER_ROLE = keccak256(toHex('LEASH_RECEIPT_BROADCASTER'));
export interface AccountPolicy {
  operator: Address;
  executor: Address;
  broadcaster: Address;
  recovery: Address;
  receipt: Address;
}
export function receiptRequestHash(requestId: string): Hex {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(requestId))
    throw new Error('Canonical request UUID required');
  return keccak256(toHex(requestId));
}

function validatePolicy(policy: AccountPolicy) {
  for (const address of Object.values(policy))
    if (getAddress(address) === zeroAddress) throw new Error('Zero address forbidden');
  if (
    new Set(
      [policy.operator, policy.executor, policy.broadcaster, policy.recovery].map((a) =>
        a.toLowerCase(),
      ),
    ).size !== 4
  )
    throw new Error('Operator, executor, broadcaster and recovery must be separate');
}

export function accountPolicyDigest(requestId: string, policy: AccountPolicy): Hex {
  receiptRequestHash(requestId);
  validatePolicy(policy);
  return keccak256(
    toHex(
      JSON.stringify({
        requestId,
        chain: SEPOLIA_CHAIN_ID,
        operator: policy.operator.toLowerCase(),
        executor: policy.executor.toLowerCase(),
        broadcaster: policy.broadcaster.toLowerCase(),
        recovery: policy.recovery.toLowerCase(),
        receipt: policy.receipt.toLowerCase(),
        selector: RECEIPT_SELECTOR,
        signingActions: [3],
        broadcastingActions: [6],
        timeLock: 86400,
      }),
    ),
  );
}
export function officialSepolia() {
  const network = resolveOfficialNetwork(official as OfficialAddressesFile, SEPOLIA_CHAIN_ID);
  assertNetworkIsOfficial(network);
  return { network, ...getOfficialBasicMint(network), gas: basicFactorySendGasLimit(network) };
}
const factoryViews = parseAbi([
  'function implementation() view returns (address)',
  'function predictClone(address,address,uint256,bytes32) view returns (address)',
  'function isClone(address) view returns (bool)',
]);

export async function predictGovernedAccount(
  client: PublicClient,
  requestId: string,
  operator: Address,
  blockNumber?: bigint,
) {
  if ((await client.getChainId()) !== SEPOLIA_CHAIN_ID)
    throw new Error('Only Sepolia is supported');
  const manifest = officialSepolia();
  const factory = getContract({ address: manifest.factory, abi: factoryViews, client });
  const [implementation, predicted] = await Promise.all([
    factory.read.implementation({ blockNumber }),
    factory.read.predictClone([operator, operator, 0n, receiptRequestHash(requestId)], {
      blockNumber,
    }),
  ]);
  if (!isAddressEqual(implementation, manifest.implementation))
    throw new Error('Factory implementation does not match pinned manifest');
  return predicted;
}

async function matchesGovernedAccount(
  client: PublicClient,
  requestId: string,
  account: Address,
  expected: AccountPolicy,
  blockNumber: bigint,
) {
  const manifest = officialSepolia();
  const [predicted, lineage, runtime] = await Promise.all([
    predictGovernedAccount(client, requestId, expected.operator, blockNumber),
    client.readContract({
      address: manifest.factory,
      abi: factoryViews,
      functionName: 'isClone',
      args: [account],
      blockNumber,
    }),
    client.getCode({ address: account, blockNumber }),
  ]);
  // BasicFactory uses OpenZeppelin Clones.cloneDeterministic (ERC-1167).
  const canonicalRuntime =
    '0x363d3d373d3d3d363d73' +
    manifest.implementation.slice(2).toLowerCase() +
    '5af43d82803e903d91602b57fd5bf3';
  return (
    lineage && isAddressEqual(predicted, account) && runtime?.toLowerCase() === canonicalRuntime
  );
}

export async function provisionGovernedAccount(input: {
  requestId: string;
  policy: AccountPolicy;
  approvedPolicyDigest: Hex;
  client: PublicClient;
  execute: TransactionExecutor;
}) {
  const approval = accountPolicyDigest(input.requestId, input.policy);
  if (approval !== input.approvedPolicyDigest) throw new Error('Policy approval does not match');
  const manifest = officialSepolia();
  const factory = new BasicFactory(
    input.client,
    undefined,
    manifest.factory,
    sepolia,
    manifest.gas,
  );
  const salt = receiptRequestHash(input.requestId);
  const predicted = await predictGovernedAccount(
    input.client,
    input.requestId,
    input.policy.operator,
  );
  const receipt = await confirmIntent(input.client, input.execute, {
    operation_id: `${input.requestId}:account`,
    authorization_digest: approval,
    chain_id: SEPOLIA_CHAIN_ID,
    sender: input.policy.operator,
    to: manifest.factory,
    value: 0n,
    gas: manifest.gas,
    data: encodeFunctionData({
      abi: basicFactoryAbi as Abi,
      functionName: 'cloneBloxDeterministic',
      args: [
        input.policy.operator,
        input.policy.broadcaster,
        input.policy.recovery,
        86400n,
        0n,
        salt,
      ],
    }),
  });
  const account = new GuardController(
    input.client,
    undefined,
    predicted,
    sepolia,
    input.policy.operator,
  );
  const [lineage, owner, recovery, broadcasters] = await Promise.all([
    factory.isClone(predicted),
    account.owner(),
    account.getRecovery(),
    account.getBroadcasters(),
  ]);
  if (
    !lineage ||
    !isAddressEqual(owner, input.policy.operator) ||
    !isAddressEqual(recovery, input.policy.recovery) ||
    broadcasters.length !== 1 ||
    !isAddressEqual(broadcasters[0]!, input.policy.broadcaster)
  )
    throw new Error('Account role readback failed');
  return {
    chain_id: SEPOLIA_CHAIN_ID,
    address: predicted,
    ...input.policy,
    evidence: [{ kind: 'transaction', ref: receipt.transactionHash }],
  };
}
export async function configureReceiptPolicy(input: {
  requestId: string;
  account: Address;
  policy: AccountPolicy;
  approvedPolicyDigest: Hex;
  client: PublicClient;
  execute: TransactionExecutor;
  /** Sign using the operator wallet, e.g. SDK buildMetaTxTypedData; never personal_sign. */
  signConfiguration: (meta: MetaTransaction, domainVersion: string) => Promise<Hex>;
  maxGasPrice: bigint;
}) {
  const { client, account, policy } = input;
  const approval = accountPolicyDigest(input.requestId, policy);
  if (approval !== input.approvedPolicyDigest || input.maxGasPrice <= 0n)
    throw new Error('Policy approval and gas cap required');
  if ((await client.getChainId()) !== SEPOLIA_CHAIN_ID)
    throw new Error('Only Sepolia is supported');
  const block = await client.getBlock({ blockTag: 'latest' });
  if (!(await matchesGovernedAccount(client, input.requestId, account, policy, block.number)))
    throw new Error('Account does not match the approved request clone');
  const read = getContract({ client, address: account, abi: accountViews }).read;
  const at = { blockNumber: block.number, account: policy.operator };
  const [owner, recovery, broadcasters, timeLock] = await Promise.all([
    read.owner(at),
    read.getRecovery(at),
    read.getBroadcasters(at),
    read.getTimeLockPeriodSec(at),
  ]);
  if (
    !isAddressEqual(owner, policy.operator) ||
    !isAddressEqual(recovery, policy.recovery) ||
    broadcasters.length !== 1 ||
    !isAddressEqual(broadcasters[0]!, policy.broadcaster) ||
    timeLock !== 86400n
  )
    throw new Error('Account administration differs from the approved roles');
  const { network } = officialSepolia();
  const guard = new GuardController(client, undefined, account, sepolia, policy.operator);
  const guardDefinition = getOfficialAddress(network, 'GuardControllerDefinitions');
  const roleDefinition = getOfficialAddress(network, 'RuntimeRBACDefinitions');
  const guardParams = guardConfigBatchExecutionParams(client, guardDefinition, [
    {
      actionType: GuardConfigActionType.REGISTER_FUNCTION,
      data: encodeRegisterFunction(client, guardDefinition, RECEIPT_SIGNATURE, 'LEASH_RECEIPT', [
        TxAction.SIGN_META_REQUEST_AND_APPROVE,
        TxAction.EXECUTE_META_REQUEST_AND_APPROVE,
      ]),
    },
    {
      actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST,
      data: encodeAddTargetToWhitelist(client, guardDefinition, RECEIPT_SELECTOR, policy.receipt),
    },
  ]);
  const roles: RoleConfigAction[] = [];
  for (const [name, wallet, bit] of [
    ['LEASH_RESEARCH_EXECUTOR', policy.executor, 1 << 3],
    ['LEASH_RECEIPT_BROADCASTER', policy.broadcaster, 1 << 6],
  ] as const) {
    const role = keccak256(toHex(name));
    roles.push(
      {
        actionType: RoleConfigActionType.CREATE_ROLE,
        data: encodeCreateRole(client, roleDefinition, name, 1n),
      },
      {
        actionType: RoleConfigActionType.ADD_WALLET,
        data: encodeAddWallet(client, roleDefinition, role, wallet),
      },
    );
    for (const selector of [
      RECEIPT_SELECTOR,
      guardSelectors.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
    ])
      roles.push({
        actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
        data: encodeAddFunctionToRole(client, roleDefinition, role, {
          functionSelector: selector,
          grantedActionsBitmap: bit,
          handlerForSelectors: [RECEIPT_SELECTOR],
        }),
      });
  }
  const roleParams = roleConfigBatchExecutionParams(client, roleDefinition, roles);
  const evidence = [];
  for (const [step, selector, handler, params, functionName] of [
    [
      'guard',
      guardSelectors.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR,
      guardSelectors.GUARD_CONFIG_BATCH_META_SELECTOR,
      guardParams,
      'guardConfigBatchRequestAndApprove',
    ],
    [
      'roles',
      roleSelectors.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
      roleSelectors.ROLE_CONFIG_BATCH_META_SELECTOR,
      roleParams,
      'roleConfigBatchRequestAndApprove',
    ],
  ] as const) {
    const id = `${input.requestId}:policy:${step}`;
    let intent = await input.execute.resume(id, approval);
    if (!intent) {
      const signingDeadline = BigInt(Math.floor(Date.now() / 1000)) + 300n;
      const auth = await guard.createMetaTxParams(
        account,
        handler,
        TxAction.SIGN_META_REQUEST_AND_APPROVE,
        await metaTxDeadlineFor(client, 300),
        input.maxGasPrice,
        policy.operator,
      );
      // A block can advance between the SDK's duration calculation and the contract read.
      // Keep the final signed payload within the local bridge's five-minute ceiling.
      if (auth.deadline > signingDeadline) auth.deadline = signingDeadline;
      const schema = await guard.getFunctionSchema(selector);
      const meta = await guard.generateUnsignedMetaTransactionForNew(
        policy.operator,
        account,
        0n,
        15_000_000n,
        schema.operationType,
        selector,
        params,
        auth,
      );
      meta.signature = await input.signConfiguration(meta, await guard.protocolVersion());
      intent = {
        operation_id: id,
        authorization_digest: approval,
        chain_id: SEPOLIA_CHAIN_ID,
        sender: policy.broadcaster,
        // eth_estimateGas may succeed when the account catches an out-of-gas inner call.
        gas: 30_000_000n,
        to: account,
        value: 0n,
        data: encodeFunctionData({ abi: basicAccountAbi as Abi, functionName, args: [meta] }),
      } satisfies TransactionIntent;
    }
    const receipt = await confirmIntent(client, input.execute, intent);
    assertInnerSuccess(receipt, { address: account, failOnCancelled: true });
    const inner = readInnerOutcomes(receipt, { address: account });
    if (inner.length !== 1 || inner[0]!.status !== TxStatus.COMPLETED)
      throw new Error('Missing successful Bloxchain inner execution');
    evidence.push({ kind: 'transaction', ref: receipt.transactionHash });
  }
  const outcome = await readAccountPolicy(client, account, policy, input.requestId);
  return { ...outcome, evidence: [...evidence, ...(outcome.evidence ?? [])] };
}
interface Permission {
  functionSelector: Hex;
  grantedActionsBitmap: number;
  handlerForSelectors: readonly Hex[];
}
export function matchesReceiptPermissions(permissions: readonly Permission[], bit: number) {
  return (
    permissions.length === 2 &&
    [RECEIPT_SELECTOR, guardSelectors.REQUEST_AND_APPROVE_EXECUTION_SELECTOR].every((selector) =>
      permissions.some(
        (p) =>
          p.functionSelector === selector &&
          Number(p.grantedActionsBitmap) === bit &&
          p.handlerForSelectors.length === 1 &&
          p.handlerForSelectors[0] === RECEIPT_SELECTOR,
      ),
    )
  );
}
const accountViews = parseAbi([
  'function owner() view returns (address)',
  'function getRecovery() view returns (address)',
  'function getBroadcasters() view returns (address[])',
  'function getSupportedRoles() view returns (bytes32[])',
  'function getAuthorizedWallets(bytes32) view returns (address[])',
  'function getActiveRolePermissions(bytes32) view returns ((bytes4 functionSelector, uint16 grantedActionsBitmap, bytes4[] handlerForSelectors)[])',
  'function getFunctionWhitelistTargets(bytes4) view returns (address[])',
  'function getTimeLockPeriodSec() view returns (uint256)',
  'function getHooks(bytes4) view returns (address[])',
]);

// SDK 2.0.2 exports text-encoded role hashes. Hash the same names the deployed EngineBlox uses.
const protocolRoles = ['OWNER_ROLE', 'RECOVERY_ROLE', 'BROADCASTER_ROLE'].map((name) =>
  keccak256(toHex(name)),
);
const definitionViews = parseAbi([
  'function getRolePermissions() pure returns ((bytes32[] roleHashes, (bytes4 functionSelector,uint16 grantedActionsBitmap,bytes4[] handlerForSelectors)[] functionPermissions))',
]);

async function protocolPermissionsMatch(
  client: PublicClient,
  account: Address,
  operator: Address,
  blockNumber: bigint,
) {
  const { network } = officialSepolia();
  const read = getContract({ address: account, client, abi: accountViews }).read;
  const [definitions, observed] = await Promise.all([
    Promise.all(
      (
        [
          'GuardControllerDefinitions',
          'SecureOwnableDefinitions',
          'RuntimeRBACDefinitions',
        ] as const
      ).map((name) =>
        client.readContract({
          address: getOfficialAddress(network, name),
          abi: definitionViews,
          functionName: 'getRolePermissions',
          blockNumber,
        }),
      ),
    ),
    Promise.all(
      protocolRoles.map((role) =>
        read.getActiveRolePermissions([role], { account: operator, blockNumber }),
      ),
    ),
  ]);
  const key = (p: Permission) =>
    [p.functionSelector, p.grantedActionsBitmap, ...[...p.handlerForSelectors].sort()].join(':');
  return protocolRoles.every((role, index) => {
    const expected = definitions
      .flatMap((d) => d.functionPermissions.filter((_p, i) => d.roleHashes[i] === role))
      .map(key)
      .sort();
    const actual = observed[index]!.map(key).sort();
    return actual.length === expected.length && expected.every((grant, i) => grant === actual[i]);
  });
}

export async function readAccountPolicy(
  client: PublicClient,
  account: Address,
  expected: AccountPolicy,
  requestId: string,
): Promise<CheckOutcome> {
  const observed_at = new Date().toISOString();
  try {
    validatePolicy(expected);
    const block = await client.getBlock({ blockTag: 'latest' });
    const at = { blockNumber: block.number, account: expected.operator };
    const { read } = getContract({ address: account, abi: accountViews, client });
    const [
      lineage,
      owner,
      recovery,
      broadcasters,
      supportedRoles,
      executors,
      relays,
      signPermissions,
      broadcastPermissions,
      targets,
      timeLock,
      receiptHooks,
      handlerHooks,
      protocolGrants,
    ] = await Promise.all([
      matchesGovernedAccount(client, requestId, account, expected, block.number),
      read.owner(at),
      read.getRecovery(at),
      read.getBroadcasters(at),
      read.getSupportedRoles(at),
      read.getAuthorizedWallets([EXECUTOR_ROLE], at),
      read.getAuthorizedWallets([RECEIPT_BROADCASTER_ROLE], at),
      read.getActiveRolePermissions([EXECUTOR_ROLE], at),
      read.getActiveRolePermissions([RECEIPT_BROADCASTER_ROLE], at),
      read.getFunctionWhitelistTargets([RECEIPT_SELECTOR], at),
      read.getTimeLockPeriodSec(at),
      read.getHooks([RECEIPT_SELECTOR], at),
      read.getHooks([guardSelectors.REQUEST_AND_APPROVE_EXECUTION_SELECTOR], at),
      protocolPermissionsMatch(client, account, expected.operator, block.number),
    ]);
    if ((await client.getBlock({ blockNumber: block.number })).hash !== block.hash)
      throw new Error('Observation block was reorganized');
    const expectedRoles = [...protocolRoles, EXECUTOR_ROLE, RECEIPT_BROADCASTER_ROLE];
    const sole = (values: readonly Address[], value: Address) =>
      values.length === 1 && isAddressEqual(values[0]!, value);
    const valid =
      lineage &&
      protocolGrants &&
      isAddressEqual(owner, expected.operator) &&
      isAddressEqual(recovery, expected.recovery) &&
      sole(broadcasters, expected.broadcaster) &&
      supportedRoles.length === expectedRoles.length &&
      expectedRoles.every((role) => supportedRoles.some((actual) => actual === role)) &&
      sole(executors, expected.executor) &&
      sole(relays, expected.broadcaster) &&
      matchesReceiptPermissions(signPermissions, 1 << 3) &&
      matchesReceiptPermissions(broadcastPermissions, 1 << 6) &&
      sole(targets, expected.receipt) &&
      timeLock === 86400n &&
      !receiptHooks.length &&
      !handlerHooks.length;
    return {
      result: valid ? 'verified' : 'failed',
      method: 'bloxchain_policy_readback',
      observed_at,
      expires_at: new Date(Date.now() + 300_000).toISOString(),
      evidence: [{ kind: 'block', ref: `eip155:${SEPOLIA_CHAIN_ID}:${block.number}` }],
      detail: {
        account,
        owner,
        recovery,
        broadcasters,
        executors,
        supported_roles: supportedRoles,
        permitted_targets: targets,
        receipt_selector: RECEIPT_SELECTOR,
        block_hash: block.hash,
      },
    };
  } catch {
    return {
      result: 'unavailable',
      method: 'bloxchain_policy_readback',
      observed_at,
      detail: { reason: 'policy_read_failed' },
    };
  }
}
