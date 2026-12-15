import {
  isAddressEqual,
  labelhash,
  parseAbi,
  zeroAddress,
  type Address,
  type PublicClient,
} from 'viem';
import { normalize } from 'viem/ens';
import {
  agentRecordSchema,
  httpsUrlSchema,
  type AgentRecord,
  type CheckOutcome,
} from '@onleash/shared';
import {
  SEPOLIA_CHAIN_ID,
  ensRegistryAbi,
  identityRegistryAbi,
  registryVerificationKey,
  type IdentityConfig,
} from './chain.js';

import { ONLEASH_SEPOLIA } from './deployment.js';
import { onleashRequestResolver } from './resolver.js';
export { ONLEASH_SEPOLIA } from './deployment.js';

const parentAbi = parseAbi([
  'function getOwner(uint256 anyId) view returns(address)',
  'function getExpiry(uint256 anyId) view returns(uint64)',
  'function getSubregistry(string label) view returns(address)',
  'function getResolver(string label) view returns(address)',
]);
const factoryAbi = parseAbi(['function verifyContract(address proxy) view returns(address)']);
const v2Abi = parseAbi(['function isENSv2() view returns(bool)']);

function observation(result: CheckOutcome['result'], reason: string): CheckOutcome {
  const now = Date.now();
  return {
    result,
    method: 'onleash_sepolia_readback',
    observed_at: new Date(now).toISOString(),
    expires_at: new Date(now + 300_000).toISOString(),
    detail: { reason },
  };
}

async function parentAt(client: PublicClient, blockNumber: bigint) {
  const config = ONLEASH_SEPOLIA;
  const labelId = BigInt(labelhash('onleash'));
  const read = (functionName: 'getOwner' | 'getExpiry' | 'getResolver' | 'getSubregistry') =>
    client.readContract({
      address: config.ethRegistry,
      abi: parentAbi,
      functionName,
      args: functionName === 'getOwner' || functionName === 'getExpiry' ? [labelId] : ['onleash'],
      blockNumber,
    });
  const [owner, expiry, resolver, registry, resolverImpl, registryImpl, resolved, block, v2] =
    await Promise.all([
      read('getOwner'),
      read('getExpiry'),
      read('getResolver'),
      read('getSubregistry'),
      client.readContract({
        address: config.factory,
        abi: factoryAbi,
        functionName: 'verifyContract',
        args: [config.resolver],
        blockNumber,
      }),
      client.readContract({
        address: config.factory,
        abi: factoryAbi,
        functionName: 'verifyContract',
        args: [config.parentRegistry],
        blockNumber,
      }),
      client.getEnsAddress({
        name: config.parentName,
        universalResolverAddress: config.universalResolver,
        blockNumber,
      }),
      client.getBlock({ blockNumber }),
      client.readContract({
        address: config.universalResolver,
        abi: v2Abi,
        functionName: 'isENSv2',
        blockNumber,
      }),
    ]);
  return (
    v2 &&
    isAddressEqual(owner as Address, config.owner) &&
    (expiry as bigint) > block.timestamp &&
    isAddressEqual(resolver as Address, config.resolver) &&
    isAddressEqual(registry as Address, config.parentRegistry) &&
    isAddressEqual(resolverImpl, config.resolverImplementation) &&
    isAddressEqual(registryImpl, config.registryImplementation) &&
    !!resolved &&
    isAddressEqual(resolved, config.owner)
  );
}

async function observationBlock(client: PublicClient) {
  if (client.ccipRead !== false || (await client.getChainId()) !== SEPOLIA_CHAIN_ID)
    throw new Error('On-chain Sepolia reads required');
  return client.getBlockNumber();
}

export async function verifyOnleashParent(
  client: PublicClient,
  atBlock?: bigint,
): Promise<CheckOutcome> {
  try {
    const latest = await observationBlock(client);
    const blockNumber = atBlock ?? latest;
    const valid = await parentAt(client, blockNumber);
    return {
      ...observation(valid ? 'verified' : 'failed', 'parent_owner_expiry_pointers_and_provenance'),
      evidence: [{ kind: 'block', ref: `eip155:${SEPOLIA_CHAIN_ID}:${blockNumber}` }],
    };
  } catch {
    return observation('unavailable', 'parent_chain_read_failed');
  }
}

export interface DiscoveredIdentity {
  name: string;
  owner: Address;
  endpoint: string;
  registry: NonNullable<AgentRecord['registry']>;
  governed_account?: NonNullable<AgentRecord['governed_account']>;
}

export interface DiscoveryResult {
  outcome: CheckOutcome;
  identity?: DiscoveredIdentity;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function parseContext(text: string | null, name: string) {
  if (!text || text.length > 4096) return;
  const context = parseJson(text);
  if (
    !record(context) ||
    context.name !== name ||
    typeof context.registry !== 'string' ||
    context.registry.toLowerCase() !==
      `eip155:${SEPOLIA_CHAIN_ID}:${ONLEASH_SEPOLIA.identityRegistry.toLowerCase()}` ||
    typeof context.agent_id !== 'string' ||
    !/^(0|[1-9][0-9]{0,77})$/.test(context.agent_id) ||
    BigInt(context.agent_id) >= 1n << 256n
  )
    return;
  const account = agentRecordSchema.shape.governed_account.safeParse(context.governed_account);
  if (account.success) return { agentId: context.agent_id, account: account.data };
}

function sameAccount(
  a: DiscoveredIdentity['governed_account'],
  b: DiscoveredIdentity['governed_account'],
) {
  // Both values are projected by the shared strict schema, in a stable field order.
  return JSON.stringify(a)?.toLowerCase() === JSON.stringify(b)?.toLowerCase();
}

/** onleash publishes inline ERC-8004 documents. Never fetch a URI supplied by a token. */
function metadataMatches(uri: string, identity: DiscoveredIdentity) {
  const prefix = 'data:application/json;base64,';
  if (!uri.startsWith(prefix) || uri.length > 32768) return false;
  const encoded = uri.slice(prefix.length);
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) return false;
  const metadata = parseJson(bytes.toString('utf8'));
  if (
    !record(metadata) ||
    metadata.type !== 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1' ||
    metadata.name !== identity.name ||
    metadata.active !== true ||
    !Array.isArray(metadata.services)
  )
    return false;
  const matchesService = (name: string, endpoint: string) => {
    const services = (metadata.services as unknown[]).filter((s) => record(s) && s.name === name);
    return services.length === 1 && record(services[0]) && services[0].endpoint === endpoint;
  };
  const account = agentRecordSchema.shape.governed_account.safeParse(metadata.governed_account);
  return (
    matchesService('ENS', identity.name) &&
    matchesService('A2A', identity.endpoint) &&
    account.success &&
    sameAccount(account.data, identity.governed_account)
  );
}

/** Resolve a onleash name independently at one block. No participant endpoint is contacted. */
export async function resolveOnleashIdentity(
  client: PublicClient,
  input: string,
): Promise<DiscoveryResult> {
  let name: string;
  try {
    if (!input || input.length > 255) throw new Error();
    name = normalize(input);
  } catch {
    return { outcome: observation('failed', 'invalid_agent_name') };
  }
  const [label, ...parent] = name.split('.');
  if (!label || parent.join('.') !== ONLEASH_SEPOLIA.parentName)
    return { outcome: observation('failed', 'expected_direct_onleash_subname') };
  try {
    const blockNumber = await observationBlock(client);
    const observed = (result: CheckOutcome['result'], reason: string): CheckOutcome => ({
      ...observation(result, reason),
      evidence: [{ kind: 'block', ref: `eip155:${SEPOLIA_CHAIN_ID}:${blockNumber}` }],
    });
    if (!(await parentAt(client, blockNumber)))
      return { outcome: observed('failed', 'parent_configuration_changed') };
    const text = (key: string) =>
      client.getEnsText({
        name,
        key,
        universalResolverAddress: ONLEASH_SEPOLIA.universalResolver,
        blockNumber,
      });
    const child = (functionName: 'getOwner' | 'getExpiry') =>
      client.readContract({
        address: ONLEASH_SEPOLIA.parentRegistry,
        abi: ensRegistryAbi,
        functionName,
        args: [BigInt(labelhash(label))],
        blockNumber,
      });
    // A missing name can make a resolver revert. Inspect ownership before resolving text
    // so an unissued or expired child is a definite failure rather than an apparent outage.
    const [owner, expiry, resolver, block] = await Promise.all([
      child('getOwner'),
      child('getExpiry'),
      client.readContract({
        address: ONLEASH_SEPOLIA.parentRegistry,
        abi: ensRegistryAbi,
        functionName: 'getResolver',
        args: [label],
        blockNumber,
      }),
      client.getBlock({ blockNumber }),
    ]);
    if (
      typeof owner !== 'string' ||
      isAddressEqual(owner, zeroAddress) ||
      typeof expiry !== 'bigint' ||
      expiry <= block.timestamp ||
      expiry <= BigInt(Math.floor(Date.now() / 1000))
    )
      return { outcome: observed('failed', 'unissued_or_expired_child') };
    if (!isAddressEqual(resolver, ONLEASH_SEPOLIA.resolver)) {
      const match =
        /^agent-([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/.exec(label);
      if (
        !match ||
        !isAddressEqual(resolver, onleashRequestResolver(match.slice(1).join('-')).address)
      )
        return { outcome: observed('failed', 'unexpected_child_resolver') };
      const implementation = await client.readContract({
        address: ONLEASH_SEPOLIA.factory,
        abi: factoryAbi,
        functionName: 'verifyContract',
        args: [resolver],
        blockNumber,
      });
      if (!isAddressEqual(implementation, ONLEASH_SEPOLIA.resolverImplementation))
        return { outcome: observed('failed', 'unexpected_child_resolver_implementation') };
    }
    const [endpoint, rawContext] = await Promise.all([
      text('agent-endpoint[a2a]'),
      text('agent-context'),
    ]);
    const context = parseContext(rawContext, name);
    if (!context || !endpoint || !httpsUrlSchema.safeParse(endpoint).success)
      return { outcome: observed('failed', 'invalid_discovery_records') };
    const registry = {
      chain_id: SEPOLIA_CHAIN_ID,
      standard: 'ERC-8004' as const,
      address: ONLEASH_SEPOLIA.identityRegistry,
      agent_id: context.agentId,
    };
    const token = (functionName: 'ownerOf' | 'tokenURI') =>
      client.readContract({
        abi: identityRegistryAbi,
        address: registry.address,
        functionName,
        args: [BigInt(context.agentId)],
        blockNumber,
      });
    const [tokenOwner, uri, binding] = await Promise.all([
      token('ownerOf'),
      token('tokenURI'),
      text(registryVerificationKey(SEPOLIA_CHAIN_ID, registry.address, context.agentId)),
    ]);
    const identity: DiscoveredIdentity = {
      name,
      endpoint,
      owner,
      registry,
      ...(context.account && { governed_account: context.account }),
    };
    if (
      !binding ||
      !isAddressEqual(owner, tokenOwner as Address) ||
      !metadataMatches(uri, identity) ||
      (context.account && !isAddressEqual(context.account.operator as Address, owner))
    )
      return { outcome: observed('failed', 'identity_binding_mismatch') };
    const outcome = observed('verified', 'name_owner_registry_and_public_metadata_verified');
    outcome.expires_at = new Date(
      Math.min(Date.parse(outcome.expires_at!), Number(expiry) * 1000),
    ).toISOString();
    return { outcome, identity };
  } catch {
    return { outcome: observation('unavailable', 'discovery_chain_read_failed') };
  }
}

/** Match the on-chain identity to a supplied report; governance and reachability are separate checks. */
export async function verifyOnleashDiscovery(
  client: PublicClient,
  agent: AgentRecord,
): Promise<CheckOutcome> {
  const { outcome, identity } = await resolveOnleashIdentity(client, agent.ens ?? '');
  if (!identity) return outcome;
  const account = agentRecordSchema.shape.governed_account.safeParse(agent.governed_account);
  if (
    agent.endpoint !== identity.endpoint ||
    !agent.registry ||
    agent.registry.chain_id !== identity.registry.chain_id ||
    agent.registry.standard !== identity.registry.standard ||
    agent.registry.address.toLowerCase() !== identity.registry.address.toLowerCase() ||
    agent.registry.agent_id !== identity.registry.agent_id ||
    !account.success ||
    !sameAccount(account.data, identity.governed_account)
  )
    return { ...outcome, result: 'failed', detail: { reason: 'supplied_agent_mismatch' } };
  return outcome;
}

/** Use only after separate publication approval; this function never signs or sends. */
export function onleashIdentityConfig(
  registry: Address,
  nameExpiry: bigint,
  authorities: Pick<IdentityConfig, 'operator' | 'issuer' | 'recordWriter'>,
  requestId?: string,
): IdentityConfig {
  if (nameExpiry > ONLEASH_SEPOLIA.parentExpiry) throw new Error('Subname outlives parent');
  return {
    registry,
    parentName: ONLEASH_SEPOLIA.parentName,
    parentRegistry: ONLEASH_SEPOLIA.parentRegistry,
    resolver: requestId ? onleashRequestResolver(requestId).address : ONLEASH_SEPOLIA.resolver,
    universalResolver: ONLEASH_SEPOLIA.universalResolver,
    operator: authorities.operator,
    issuer: authorities.issuer,
    recordWriter: authorities.recordWriter,
    nameExpiry,
  };
}
