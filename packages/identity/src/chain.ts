import { isDeepStrictEqual } from 'node:util';
import {
  createPublicClient,
  http,
  decodeEventLog,
  encodeFunctionData,
  getAddress,
  isAddressEqual,
  keccak256,
  labelhash,
  parseAbi,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from 'viem';
import { sepolia } from 'viem/chains';
import { normalize, packetToBytes } from 'viem/ens';
import {
  agentRecordSchema,
  httpsUrlSchema,
  type AgentRecord,
  type CheckOutcome,
} from '@onleash/shared';

export const SEPOLIA_CHAIN_ID = 11155111;
export function createIdentityClient(rpcUrl: string): PublicClient {
  const url = new URL(rpcUrl);
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname))
  )
    throw new Error('HTTPS RPC required');
  return createPublicClient({
    chain: sepolia,
    ccipRead: false,
    transport: http(rpcUrl, { timeout: 10_000, retryCount: 1 }),
  });
}
export interface TransactionIntent {
  operation_id: string;
  authorization_digest: Hex;
  chain_id: 11155111;
  sender: Address;
  to: Address;
  data: Hex;
  value: 0n;
  gas?: bigint;
}
/** Must durably store signed bytes BEFORE broadcasting, reuse them on retry, serialize signer nonces,
 * reject changed intent under the same operation_id, and never create a replacement registration. */
export interface TransactionExecutor {
  (intent: TransactionIntent): Promise<Hex>;
  resume(operationId: string, authorizationDigest: Hex): Promise<TransactionIntent | undefined>;
}
export async function confirmIntent(
  client: PublicClient,
  execute: TransactionExecutor,
  intent: TransactionIntent,
): Promise<TransactionReceipt> {
  if ((await client.getChainId()) !== SEPOLIA_CHAIN_ID || intent.chain_id !== SEPOLIA_CHAIN_ID)
    throw new Error('Only faucet-funded Sepolia is permitted');
  const hash = await execute(intent);
  const receipt = await client.waitForTransactionReceipt({
    hash,
    confirmations: 2,
    timeout: 120_000,
  });
  // viem can follow a replacement. Only the originally authorized transaction proves this step.
  if (receipt.transactionHash !== hash || receipt.status !== 'success')
    throw new Error('Transaction receipt does not prove the approved operation');
  const transaction = await client.getTransaction({ hash });
  if (
    !transaction.to ||
    !isAddressEqual(transaction.to, intent.to) ||
    !isAddressEqual(transaction.from, intent.sender) ||
    transaction.input !== intent.data ||
    transaction.value !== 0n
  )
    throw new Error('Transaction does not prove the approved operation');
  return receipt;
}
export const identityRegistryAbi = parseAbi([
  'function register(string agentURI) returns (uint256 agentId)',
  'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function tokenURI(uint256 tokenId) view returns (string)',
]);
export const ensRegistryAbi = parseAbi([
  'function register(string label,address owner,address registry,address resolver,uint256 roleBitmap,uint64 expiry) returns (uint256)',
  'function getOwner(uint256 anyId) view returns (address)',
  'function getResolver(string label) view returns(address)',
  'function getExpiry(uint256 anyId) view returns (uint64)',
]);
export const ensResolverAbi = parseAbi(['function setText(bytes name,string key,string value)']);
const v2Abi = parseAbi(['function isENSv2() view returns (bool)']);

export function registryVerificationKey(
  chainId: number,
  address: Address,
  agentId: string,
): string {
  if (!Number.isSafeInteger(chainId) || chainId < 1 || !/^\d+$/.test(agentId))
    throw new Error('Invalid registry identity');
  let chain = chainId.toString(16);
  if (chain.length % 2) chain = `0${chain}`;
  // ERC-7930 v1: version(2), EVM chain type(2), reference length(1), reference, address length(1), address.
  const interoperable = `0x00010000${(chain.length / 2).toString(16).padStart(2, '0')}${chain}14${getAddress(address).slice(2).toLowerCase()}`;
  return `agent-registration[${interoperable}][${agentId}]`;
}
export interface IdentityConfig {
  registry: Address;
  parentName: string;
  parentRegistry: Address;
  resolver: Address;
  universalResolver: Address;
  operator: Address;
  issuer: Address;
  recordWriter: Address;
  nameExpiry: bigint;
}
export function identityPublication(
  requestId: string,
  agent: AgentRecord,
  config: IdentityConfig,
  description: string,
) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId) || description.length > 500)
    throw new Error('Invalid public identity metadata');
  for (const signer of [config.operator, config.issuer, config.recordWriter])
    if (getAddress(signer) === zeroAddress) throw new Error('Publication signer must be nonzero');
  // Zod projects fields in schema order, including nested account roles after JSONB storage.
  const record = agentRecordSchema.parse(agent);
  const endpoint = httpsUrlSchema.parse(record.endpoint);
  const label = `agent-${requestId.replaceAll('-', '').toLowerCase()}`;
  const name = normalize(`${label}.${normalize(config.parentName)}`);
  const metadata = {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name,
    description,
    services: [
      { name: 'A2A', endpoint },
      { name: 'ENS', endpoint: name },
    ],
    active: true,
    x402Support: false,
    ...(record.governed_account ? { governed_account: record.governed_account } : {}),
  };
  const uri = `data:application/json;base64,${Buffer.from(JSON.stringify(metadata)).toString('base64')}`;
  // Bind approval to every published field and the exact registration destinations/expiry.
  const approvalDigest = keccak256(
    toHex(
      JSON.stringify({
        chainId: SEPOLIA_CHAIN_ID,
        metadata,
        registry: config.registry.toLowerCase(),
        parentRegistry: config.parentRegistry.toLowerCase(),
        resolver: config.resolver.toLowerCase(),
        operator: config.operator.toLowerCase(),
        issuer: config.issuer.toLowerCase(),
        recordWriter: config.recordWriter.toLowerCase(),
        expiry: config.nameExpiry.toString(),
      }),
    ),
  );
  return { label, name, endpoint, metadata, uri, approvalDigest };
}
export async function registerIdentity(input: {
  requestId: string;
  agent: AgentRecord;
  config: IdentityConfig;
  description: string;
  approvedPublicationDigest: Hex;
  client: PublicClient;
  execute: TransactionExecutor;
}): Promise<{ agent: AgentRecord; ens_binding: CheckOutcome; ens_resolution: CheckOutcome }> {
  const { requestId, client, execute } = input;
  // Project and snapshot the approved values before the first await. Never publish raw caller data.
  const config = { ...input.config };
  const approvedAgent = agentRecordSchema.parse(input.agent);
  if (client.ccipRead !== false)
    throw new Error('CCIP-Read must be disabled for backend resolution');
  const publication = identityPublication(requestId, approvedAgent, config, input.description);
  if (publication.approvalDigest !== input.approvedPublicationDigest)
    throw new Error('Public metadata approval does not match');
  if ((await client.getChainId()) !== SEPOLIA_CHAIN_ID)
    throw new Error('Only Sepolia is supported');
  if (
    !(await client.readContract({
      address: config.universalResolver,
      abi: v2Abi,
      functionName: 'isENSv2',
    }))
  )
    throw new Error('ENSv2 Universal Resolver required');
  const latest = await client.getBlock();
  if (config.nameExpiry <= latest.timestamp || config.nameExpiry > latest.timestamp + 366n * 86400n)
    throw new Error('Name expiry must be within one year');
  const issuanceArgs = [
    publication.label,
    config.operator,
    zeroAddress,
    config.resolver,
    (1n << 16n) | (1n << 24n),
    config.nameExpiry,
  ] as const;
  const recordsFor = (agentId: bigint) => ({
    [registryVerificationKey(SEPOLIA_CHAIN_ID, config.registry, agentId.toString())]: '1',
    'agent-endpoint[a2a]': publication.endpoint,
    'agent-context': JSON.stringify({
      name: publication.name,
      registry: `eip155:${SEPOLIA_CHAIN_ID}:${config.registry}`,
      agent_id: agentId.toString(),
      ...(approvedAgent.governed_account && { governed_account: approvedAgent.governed_account }),
    }),
  });
  const dnsName = toHex(packetToBytes(publication.name));
  const simulateText = (key: string, value: string, blockNumber: bigint) =>
    client.simulateContract({
      account: config.recordWriter,
      address: config.resolver,
      abi: ensResolverAbi,
      functionName: 'setText',
      args: [dnsName, key, value],
      blockNumber,
    });

  // Skip fresh-mint preflight when resuming a signed mint. The name may already be registered
  // by this request. Re-submitting identical journaled transactions reconciles that case.
  const fresh = !(await execute.resume(`${requestId}:erc8004`, publication.approvalDigest));
  let simulatedId: bigint | undefined;
  if (fresh) {
    const blockNumber = await client.getBlockNumber();
    const [mint] = await Promise.all([
      client.simulateContract({
        account: config.operator,
        address: config.registry,
        abi: identityRegistryAbi,
        functionName: 'register',
        args: [publication.uri],
        blockNumber,
      }),
      client.simulateContract({
        account: config.issuer,
        address: config.parentRegistry,
        abi: ensRegistryAbi,
        functionName: 'register',
        args: issuanceArgs,
        blockNumber,
      }),
    ]);
    simulatedId = mint.result;
    await Promise.all(
      Object.entries(recordsFor(simulatedId)).map(([key, value]) =>
        simulateText(key, value, blockNumber),
      ),
    );
  }
  const evidence: { kind: string; ref: string }[] = [];
  const transaction = async (step: string, sender: Address, to: Address, data: Hex) => {
    const receipt = await confirmIntent(client, execute, {
      operation_id: `${requestId}:${step}`,
      authorization_digest: publication.approvalDigest,
      chain_id: SEPOLIA_CHAIN_ID,
      sender,
      to,
      data,
      value: 0n,
    });
    evidence.push({ kind: 'transaction', ref: receipt.transactionHash });
    return receipt;
  };
  const registration = await transaction(
    'erc8004',
    config.operator,
    config.registry,
    encodeFunctionData({
      abi: identityRegistryAbi,
      functionName: 'register',
      args: [publication.uri],
    }),
  );
  let agentId: bigint | undefined;
  for (const log of registration.logs) {
    if (!isAddressEqual(log.address, config.registry)) continue;
    try {
      const event = decodeEventLog({
        abi: identityRegistryAbi,
        eventName: 'Registered',
        data: log.data,
        topics: log.topics,
      });
      if (
        isAddressEqual(event.args.owner, config.operator) &&
        event.args.agentURI === publication.uri
      )
        agentId = event.args.agentId;
    } catch {
      /* unrelated event */
    }
  }
  if (agentId === undefined) throw new Error('Registration event missing');
  await transaction(
    'ens-register',
    config.issuer,
    config.parentRegistry,
    encodeFunctionData({
      abi: ensRegistryAbi,
      functionName: 'register',
      args: issuanceArgs,
    }),
  );
  const records = recordsFor(agentId);
  if (fresh && simulatedId !== agentId) {
    // Concurrent mints can change the registration key, which can have a distinct setter grant.
    const key = registryVerificationKey(SEPOLIA_CHAIN_ID, config.registry, agentId.toString());
    await simulateText(key, '1', await client.getBlockNumber());
  }
  for (const [key, value] of Object.entries(records))
    await transaction(
      `ens-text:${key}`,
      config.recordWriter,
      config.resolver,
      encodeFunctionData({
        abi: ensResolverAbi,
        functionName: 'setText',
        args: [dnsName, key, value],
      }),
    );
  const agent: AgentRecord = {
    ...approvedAgent,
    ens: publication.name,
    registry: {
      chain_id: SEPOLIA_CHAIN_ID,
      standard: 'ERC-8004',
      address: config.registry,
      agent_id: agentId.toString(),
    },
  };
  const outcomes = await verifyIdentity({ client, agent, config, expectedUri: publication.uri });
  outcomes.ens_binding.evidence = [...evidence, ...(outcomes.ens_binding.evidence ?? [])];
  return { agent, ...outcomes };
}
export async function verifyIdentity({
  client,
  agent,
  config,
  expectedUri,
}: {
  client: PublicClient;
  agent: AgentRecord;
  config: IdentityConfig;
  expectedUri: string;
}) {
  const now = new Date().toISOString();
  const outcome = (
    result: 'verified' | 'failed' | 'unavailable',
    detail: string,
  ): CheckOutcome => ({
    result,
    method: 'sepolia_chain_read',
    observed_at: now,
    expires_at: new Date(Date.now() + 300_000).toISOString(),
    detail: { reason: detail },
  });
  try {
    if (client.ccipRead !== false) throw new Error('Off-chain gateway access is disabled');
    if (
      !agent.ens ||
      !agent.registry ||
      agent.registry.chain_id !== SEPOLIA_CHAIN_ID ||
      !isAddressEqual(agent.registry.address as Address, config.registry) ||
      (await client.getChainId()) !== SEPOLIA_CHAIN_ID ||
      !(await client.readContract({
        address: config.universalResolver,
        abi: v2Abi,
        functionName: 'isENSv2',
      }))
    )
      throw new Error('Invalid chain or registry');
    const normalized = normalize(agent.ens);
    const [label, ...parent] = normalized.split('.');
    if (!label || parent.join('.') !== normalize(config.parentName)) {
      return {
        ens_binding: outcome('failed', 'unexpected_parent'),
        ens_resolution: outcome('failed', 'unexpected_parent'),
      };
    }
    const blockNumber = await client.getBlockNumber();
    const readText = (key: string) =>
      client.getEnsText({
        name: normalize(agent.ens!),
        key,
        universalResolverAddress: config.universalResolver,
        blockNumber,
      });
    const [owner, uri, binding, endpoint, contextText, nameOwner, expiry, resolver, block] =
      await Promise.all([
        client.readContract({
          address: config.registry,
          abi: identityRegistryAbi,
          functionName: 'ownerOf',
          args: [BigInt(agent.registry.agent_id)],
          blockNumber,
        }),
        client.readContract({
          address: config.registry,
          abi: identityRegistryAbi,
          functionName: 'tokenURI',
          args: [BigInt(agent.registry.agent_id)],
          blockNumber,
        }),
        readText(
          registryVerificationKey(SEPOLIA_CHAIN_ID, config.registry, agent.registry.agent_id),
        ),
        readText('agent-endpoint[a2a]'),
        readText('agent-context'),
        client.readContract({
          address: config.parentRegistry,
          abi: ensRegistryAbi,
          functionName: 'getOwner',
          args: [BigInt(labelhash(label))],
          blockNumber,
        }),
        client.readContract({
          address: config.parentRegistry,
          abi: ensRegistryAbi,
          functionName: 'getExpiry',
          args: [BigInt(labelhash(label))],
          blockNumber,
        }),
        client.readContract({
          address: config.parentRegistry,
          abi: ensRegistryAbi,
          functionName: 'getResolver',
          args: [label],
          blockNumber,
        }),
        client.getBlock({ blockNumber }),
      ]);
    const bindingValid =
      isAddressEqual(owner, config.operator) &&
      isAddressEqual(nameOwner, config.operator) &&
      isAddressEqual(resolver, config.resolver) &&
      expiry === config.nameExpiry &&
      expiry > block.timestamp &&
      expiry > BigInt(Math.floor(Date.now() / 1000)) &&
      uri === expectedUri &&
      !!binding;
    const expectedContext = {
      name: normalized,
      registry: `eip155:${SEPOLIA_CHAIN_ID}:${config.registry}`,
      agent_id: agent.registry.agent_id,
      ...(agent.governed_account && { governed_account: agent.governed_account }),
    };
    let contextMatches = false;
    if (contextText && contextText.length <= 4096) {
      try {
        contextMatches = isDeepStrictEqual(JSON.parse(contextText), expectedContext);
      } catch {
        /* malformed public metadata fails the check */
      }
    }
    const resolutionValid =
      bindingValid &&
      !!endpoint &&
      endpoint === agent.endpoint &&
      httpsUrlSchema.safeParse(endpoint).success &&
      contextMatches;
    const expiresAt = new Date(Math.min(Date.now() + 300_000, Number(expiry) * 1000)).toISOString();
    const evidence = [{ kind: 'block', ref: `eip155:${SEPOLIA_CHAIN_ID}:${blockNumber}` }];
    return {
      ens_binding: {
        ...outcome(bindingValid ? 'verified' : 'failed', 'registry_and_name_readback'),
        ...(bindingValid && { expires_at: expiresAt }),
        evidence,
      },
      ens_resolution: {
        ...outcome(resolutionValid ? 'verified' : 'failed', 'universal_resolver_readback'),
        ...(resolutionValid && { expires_at: expiresAt }),
        evidence,
      },
    };
  } catch {
    return {
      ens_binding: outcome('unavailable', 'chain_read_failed'),
      ens_resolution: outcome('unavailable', 'chain_read_failed'),
    };
  }
}
