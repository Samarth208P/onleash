import {
  concat,
  encodeAbiParameters,
  encodeFunctionData,
  getCreate2Address,
  isAddressEqual,
  keccak256,
  parseAbi,
  toHex,
  zeroAddress,
  type Address,
  type PublicClient,
} from 'viem';
import type { CheckOutcome } from '@onleash/shared';
import { ONLEASH_SEPOLIA as deployment } from './deployment.js';

export const ENS_TEXT_ROLE = 1n << 4n;
export const ENS_TEXT_ADMIN_ROLE = ENS_TEXT_ROLE << 128n;
export const ensOperationalAbi = parseAbi([
  'function proxyLogic() view returns (address)',
  'function verifyContract(address proxy) view returns (address)',
  'function deployProxy(address implementation,uint256 salt,bytes data) returns (address)',
  'function initialize((address account,uint256 roleBitmap)[] grants,bytes[] calls)',
  'function roles(uint256 resource,address account) view returns (uint256)',
  'function roleCount(uint256 resource) view returns (uint256)',
  'function grantRootRoles(uint256 roleBitmap,address account) returns (bool)',
  'function revokeRootRoles(uint256 roleBitmap,address account) returns (bool)',
]);

/** The parent administrator deploys a distinct instance for each canonical qualification request. */
export function onleashRequestResolver(requestId: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(requestId))
    throw Error('Canonical qualification request UUID required');
  const salt = BigInt(keccak256(toHex(`leash-agent-resolver-v1:${requestId}`)));
  const outerSalt = keccak256(
    encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [deployment.owner, salt]),
  );
  const creationCode = concat([
    '0x3d604d80600a3d3981f3363d3d373d3d3d363d73',
    deployment.proxyLogic,
    '0x5af43d82803e903d91602b57fd5bf3',
    outerSalt,
  ]);
  return {
    address: getCreate2Address({
      from: deployment.factory,
      salt: outerSalt,
      bytecodeHash: keccak256(creationCode),
    }),
    salt,
  };
}

/** Public unsigned calldata only. No role is granted on the parent's shared resolver. */
export function isolatedResolverDeployment(requestId: string, writer: Address) {
  if (isAddressEqual(writer, zeroAddress) || isAddressEqual(writer, deployment.owner))
    throw Error('A dedicated nonzero resolver writer is required');
  const predicted = onleashRequestResolver(requestId);
  const initializer = encodeFunctionData({
    abi: ensOperationalAbi,
    functionName: 'initialize',
    args: [
      [
        { account: writer, roleBitmap: ENS_TEXT_ROLE },
        { account: deployment.owner, roleBitmap: ENS_TEXT_ADMIN_ROLE },
      ],
      [],
    ],
  });
  return {
    chainId: deployment.chainId,
    from: deployment.owner,
    to: deployment.factory,
    value: 0n,
    data: encodeFunctionData({
      abi: ensOperationalAbi,
      functionName: 'deployProxy',
      args: [deployment.resolverImplementation, predicted.salt, initializer],
    }),
    resolver: predicted.address,
  };
}

export async function verifyOnleashRequestResolver(
  client: PublicClient,
  requestId: string,
  writer: Address,
): Promise<CheckOutcome> {
  const now = Date.now();
  const common = {
    method: 'isolated_ens_resolver_readback',
    observed_at: new Date(now).toISOString(),
    expires_at: new Date(now + 300000).toISOString(),
  };
  try {
    if (client.ccipRead !== false || (await client.getChainId()) !== deployment.chainId)
      throw Error('Read-only Sepolia client required');
    const resolver = onleashRequestResolver(requestId).address;
    const block = await client.getBlock();
    if (block.number === null || !block.hash) throw Error('Mined block required');
    const blockNumber = block.number;
    const read = (
      functionName: 'roles' | 'roleCount',
      args: readonly [bigint, Address] | readonly [bigint],
    ) =>
      client.readContract({
        address: resolver,
        abi: ensOperationalAbi,
        functionName,
        args,
        blockNumber,
      });
    const [logic, implementation, writerRoles, adminRoles, count] = await Promise.all([
      client.readContract({
        address: deployment.factory,
        abi: ensOperationalAbi,
        functionName: 'proxyLogic',
        blockNumber,
      }),
      client.readContract({
        address: deployment.factory,
        abi: ensOperationalAbi,
        functionName: 'verifyContract',
        args: [resolver],
        blockNumber,
      }),
      read('roles', [0n, writer]),
      read('roles', [0n, deployment.owner]),
      read('roleCount', [0n]),
    ]);
    if ((await client.getBlock({ blockNumber })).hash !== block.hash)
      throw Error('Resolver observation reorganized');
    const valid =
      !isAddressEqual(writer, deployment.owner) &&
      !isAddressEqual(writer, zeroAddress) &&
      isAddressEqual(logic, deployment.proxyLogic) &&
      isAddressEqual(implementation, deployment.resolverImplementation) &&
      writerRoles === ENS_TEXT_ROLE &&
      adminRoles === ENS_TEXT_ADMIN_ROLE &&
      count === (ENS_TEXT_ROLE | ENS_TEXT_ADMIN_ROLE);
    return {
      ...common,
      result: valid ? 'verified' : 'failed',
      detail: { reason: 'request_resolver_provenance_and_root_roles', resolver },
      evidence: [{ kind: 'block', ref: `eip155:${deployment.chainId}:${blockNumber}` }],
    };
  } catch {
    return {
      ...common,
      result: 'unavailable',
      detail: { reason: 'request_resolver_missing_or_read_failed' },
    };
  }
}
