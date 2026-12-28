import { getAddress, isAddressEqual, parseAbi, type Address, type PublicClient } from 'viem';
import { addressSchema, distinctAddresses } from '@leash/shared';
import { SEPOLIA_CHAIN_ID } from './chain.js';
import { officialSepolia } from './governed.js';
import { ONLEASH_SEPOLIA, verifyOnleashParent } from './onleash.js';
import { ensOperationalAbi } from './resolver.js';

/** Public deployment settings only. Never pass wallet keys or RPC credentials here. */
export interface IdentityDeploymentConfig {
  issuer?: string | undefined;
  recordWriter?: string | undefined;
  executor?: string | undefined;
  broadcaster?: string | undefined;
  recovery?: string | undefined;
  receipt?: string | undefined;
  receiptOrganizer?: string | undefined;
  /** Optional because the participant operator differs for each request. */
  operator?: string | undefined;
  maxFeePerGasWei?: string | undefined;
}

export interface IdentityDeploymentCheck {
  id: string;
  scope: 'configuration' | 'network';
  status: 'passed' | 'blocked' | 'unavailable';
  reason: string;
  action: string;
  evidence?: { kind: string; ref: string }[];
}

export interface IdentityDeploymentReport {
  scope: 'deployment_prerequisites';
  status: 'observed' | 'blocked' | 'unavailable';
  observed_at: string;
  expires_at: string;
  checks: IdentityDeploymentCheck[];
  limitations: string[];
}

const addressSettings = {
  issuer: 'LEASH_ENS_ISSUER_ADDRESS',
  recordWriter: 'LEASH_ENS_WRITER_ADDRESS',
  executor: 'LEASH_EXECUTOR_ADDRESS',
  broadcaster: 'LEASH_BROADCASTER_ADDRESS',
  recovery: 'LEASH_RECOVERY_ADDRESS',
  receipt: 'LEASH_RECEIPT_ADDRESS',
  receiptOrganizer: 'LEASH_RECEIPT_ORGANIZER',
} as const;

function address(value: string | undefined): Address | undefined {
  const parsed = addressSchema.safeParse(value);
  if (parsed.success) return getAddress(parsed.data);
}

/** Check the pilot's full root delegation at the same block as the parent observation. */
export async function hasPublicationRoles(
  client: PublicClient,
  blockNumber: bigint,
  issuer: Address,
  writer: Address,
): Promise<boolean> {
  const { owner, parentRegistry, resolver } = ONLEASH_SEPOLIA;
  if (!distinctAddresses([owner, issuer, writer])) return false;
  const roles = (address: Address, authority: Address) =>
    client.readContract({
      address,
      abi: ensOperationalAbi,
      functionName: 'roles',
      args: [0n, authority],
      blockNumber,
    });
  // ENS packs the count for each role into a four-bit field. The parent holds one of each.
  const ownerRoles = BigInt('0x' + '1'.repeat(64));
  const matches = async (address: Address, issuerRoles: bigint) => {
    const [admin, issue, write, counts] = await Promise.all([
      roles(address, owner),
      roles(address, issuer),
      roles(address, writer),
      client.readContract({
        address,
        abi: ensOperationalAbi,
        functionName: 'roleCount',
        args: [0n],
        blockNumber,
      }),
    ]);
    return (
      admin === ownerRoles &&
      issue === issuerRoles &&
      write === 0n &&
      counts === ownerRoles + issuerRoles
    );
  };
  const [registryOk, resolverOk] = await Promise.all([
    matches(parentRegistry, 1n),
    matches(resolver, 0n),
  ]);
  return registryOk && resolverOk;
}

/** Configuration presence is not proof of permissions, deployment, or qualification. */
export function inspectIdentityDeploymentConfig(
  config: IdentityDeploymentConfig,
): IdentityDeploymentCheck[] {
  const checks: IdentityDeploymentCheck[] = Object.entries(addressSettings).map(([key, env]) => ({
    id: `config.${key}`,
    scope: 'configuration',
    status: address(config[key as keyof typeof addressSettings]) ? 'passed' : 'blocked',
    reason: address(config[key as keyof typeof addressSettings])
      ? 'public_address_configured'
      : 'public_address_missing_or_invalid',
    action: `Set ${env} to the reviewed nonzero Sepolia address.`,
  }));
  const roles = Object.keys(addressSettings).map(
    (key) => config[key as keyof typeof addressSettings],
  );
  if (config.operator !== undefined) roles.push(config.operator);
  const separate = distinctAddresses(roles);
  checks.push({
    id: 'config.account_roles',
    scope: 'configuration',
    status: separate ? 'passed' : 'blocked',
    reason: separate ? 'account_roles_separate' : 'account_roles_missing_invalid_or_reused',
    action: 'Use distinct addresses for all authorities and the receipt contract.',
  });
  const parentIsolated = roles.every((role) => {
    const valid = address(role);
    return valid && !isAddressEqual(valid, ONLEASH_SEPOLIA.owner);
  });
  checks.push({
    id: 'config.parent_isolation',
    scope: 'configuration',
    status: parentIsolated ? 'passed' : 'blocked',
    reason: parentIsolated
      ? 'parent_admin_not_operational'
      : 'operational_roles_missing_or_parent_admin',
    action: 'Keep the onleash.eth parent administrator outside operational service roles.',
  });
  const fee = config.maxFeePerGasWei;
  const feeBounded = !!fee && /^[1-9][0-9]{0,19}$/.test(fee);
  checks.push({
    id: 'config.fee_cap',
    scope: 'configuration',
    status: feeBounded ? 'passed' : 'blocked',
    reason: feeBounded ? 'positive_fee_cap_configured' : 'fee_cap_missing_or_invalid',
    action: 'Set LEASH_MAX_FEE_WEI to a reviewed positive integer before using the signing CLI.',
  });
  return checks;
}

const views = parseAbi([
  'function supportsInterface(bytes4) view returns (bool)',
  'function implementation() view returns (address)',
  'function organizer() view returns (address)',
]);
const implementationSlot = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
// The same reviewed Sepolia implementation recorded in the integration manifest/runbook.
const identityImplementation = '0x7274e874ca62410a93bd8bf61c69d8045e399c02';

/** Read-only diagnostic. It never creates a signer, signs, simulates or broadcasts a transaction. */
export async function checkIdentityDeployment(input: {
  config: IdentityDeploymentConfig;
  client?: PublicClient;
  /** A public infrastructure view must not query sender balances. */
  skipBalances?: boolean;
}): Promise<IdentityDeploymentReport> {
  // Snapshot caller input before awaiting RPC; do not leak mutable or unknown environment fields.
  const config = { ...input.config };
  const checks = inspectIdentityDeploymentConfig(config);
  const now = Date.now();
  const add = (
    id: string,
    status: IdentityDeploymentCheck['status'],
    reason: string,
    action: string,
    evidence?: IdentityDeploymentCheck['evidence'],
  ) =>
    checks.push({
      id,
      scope: 'network',
      status,
      reason,
      action,
      ...(evidence ? { evidence } : {}),
    });
  const { client } = input;
  if (!client) {
    add('network.rpc', 'unavailable', 'rpc_not_configured', 'Configure LEASH_SEPOLIA_RPC_URL.');
  } else {
    try {
      if (client.ccipRead !== false || (await client.getChainId()) !== SEPOLIA_CHAIN_ID) {
        add(
          'network.rpc',
          'blocked',
          'unsupported_chain_or_ccip_read',
          'Use Sepolia with CCIP-Read disabled.',
        );
      } else {
        const block = await client.getBlock({ blockTag: 'latest' });
        if (
          block.number === null ||
          !block.hash ||
          block.timestamp < BigInt(Math.floor(now / 1000) - 300) ||
          block.timestamp > BigInt(Math.floor(now / 1000) + 30)
        ) {
          add(
            'network.snapshot',
            'unavailable',
            'rpc_block_not_current',
            'Use a synchronized Sepolia RPC and rerun.',
          );
        } else {
          const blockNumber = block.number;
          const evidence = [
            { kind: 'block', ref: `eip155:${SEPOLIA_CHAIN_ID}:${blockNumber}` },
            { kind: 'block_hash', ref: block.hash },
          ];
          add('network.rpc', 'passed', 'sepolia_read_only_client', 'No action required.', evidence);
          const observe = async (id: string, action: string, read: () => Promise<boolean>) => {
            try {
              add(id, (await read()) ? 'passed' : 'blocked', `${id}_readback`, action, evidence);
            } catch {
              add(id, 'unavailable', `${id}_read_failed`, action, evidence);
            }
          };
          const parent = await verifyOnleashParent(client, blockNumber);
          add(
            'network.ens_parent',
            parent.result === 'verified'
              ? 'passed'
              : parent.result === 'failed'
                ? 'blocked'
                : 'unavailable',
            String(parent.detail?.reason ?? 'parent_chain_read_failed'),
            'Review the canonical ENS route, parent registration, resolver and subregistry before publication.',
            evidence,
          );
          const issuer = address(config.issuer);
          const writer = address(config.recordWriter);
          if (parent.result === 'verified' && issuer && writer) {
            await observe(
              'network.ens_permissions',
              'Verify the issuer has only registration rights on the current subregistry and the writer has no shared parent rights.',
              () => hasPublicationRoles(client, blockNumber, issuer, writer),
            );
          }
          const manifest = officialSepolia();
          await observe(
            'network.identity_registry',
            'Review the pinned ERC-8004 proxy and implementation before publication.',
            async () => {
              const [storage, proxy, implementation, erc721] = await Promise.all([
                client.getStorageAt({
                  address: ONLEASH_SEPOLIA.identityRegistry,
                  slot: implementationSlot,
                  blockNumber,
                }),
                client.getCode({ address: ONLEASH_SEPOLIA.identityRegistry, blockNumber }),
                client.getCode({ address: identityImplementation, blockNumber }),
                client.readContract({
                  address: ONLEASH_SEPOLIA.identityRegistry,
                  abi: views,
                  functionName: 'supportsInterface',
                  args: ['0x80ac58cd'],
                  blockNumber,
                }),
              ]);
              return (
                !!storage &&
                storage.toLowerCase() === `0x${'0'.repeat(24)}${identityImplementation.slice(2)}` &&
                !!proxy &&
                proxy !== '0x' &&
                !!implementation &&
                implementation !== '0x' &&
                erc721
              );
            },
          );
          await observe(
            'network.account_factory',
            'Review the pinned Bloxchain factory and account implementation.',
            async () => {
              const [factoryCode, implementationCode, actual] = await Promise.all([
                client.getCode({ address: manifest.factory, blockNumber }),
                client.getCode({ address: manifest.implementation, blockNumber }),
                client.readContract({
                  address: manifest.factory,
                  abi: views,
                  functionName: 'implementation',
                  blockNumber,
                }),
              ]);
              return (
                !!factoryCode &&
                factoryCode !== '0x' &&
                !!implementationCode &&
                implementationCode !== '0x' &&
                isAddressEqual(actual, manifest.implementation)
              );
            },
          );
          const receipt = address(config.receipt);
          const organizer = address(config.receiptOrganizer);
          if (receipt && organizer) {
            await observe(
              'network.receipt',
              'Review the receipt bytecode separately and match its organizer to LEASH_RECEIPT_ORGANIZER.',
              async () => {
                const [code, actual] = await Promise.all([
                  client.getCode({ address: receipt, blockNumber }),
                  client.readContract({
                    address: receipt,
                    abi: views,
                    functionName: 'organizer',
                    blockNumber,
                  }),
                ]);
                return !!code && code !== '0x' && isAddressEqual(actual, organizer);
              },
            );
          } else {
            add(
              'network.receipt',
              'blocked',
              'receipt_configuration_required',
              'Configure the reviewed receipt and organizer addresses.',
            );
          }
          const senders = [
            'issuer',
            'recordWriter',
            'broadcaster',
            'receiptOrganizer',
            'operator',
          ] as const;
          for (const role of input.skipBalances ? [] : senders) {
            const sender = address(config[role]);
            if (!sender) continue;
            await observe(
              `network.funds.${role}`,
              'Fund this sender with faucet Sepolia ETH; estimate each approved operation separately.',
              async () => (await client.getBalance({ address: sender, blockNumber })) > 0n,
            );
          }
          const current = await client.getBlock({ blockNumber });
          if (current.hash !== block.hash) {
            // None of the observations from the replaced block are actionable.
            for (const check of checks) if (check.scope === 'network') check.status = 'unavailable';
            add(
              'network.snapshot',
              'unavailable',
              'observed_block_replaced',
              'Rerun against the canonical Sepolia chain.',
            );
          }
        }
      }
    } catch {
      add(
        'network.rpc',
        'unavailable',
        'chain_read_failed',
        'Check the Sepolia RPC connection and rerun.',
      );
    }
  }
  return {
    scope: 'deployment_prerequisites',
    status: checks.some((check) => check.status === 'blocked')
      ? 'blocked'
      : input.skipBalances || checks.some((check) => check.status === 'unavailable')
        ? 'unavailable'
        : 'observed',
    observed_at: new Date(now).toISOString(),
    expires_at: new Date(now + 300_000).toISOString(),
    checks,
    limitations: [
      'Configuration and infrastructure observations are not proof of a published agent, a governed account, or qualified admission.',
      'Root roles alone cannot establish request-specific resolver permissions. Verify the isolated resolver and approved metadata before publication.',
      'Receipt code presence and organizer readback do not attest reviewed bytecode; verify the deployment before signing.',
      'A positive faucet balance does not prove sufficient gas. Each operation still needs a fresh estimate and fee-cap check.',
      'Operator approvals, runtime custody, account policy, allowed/rejected transaction evidence and receiver verification remain per-request checks.',
    ],
  };
}
