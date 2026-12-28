import { distinctAddresses } from '@leash/shared';
import {
  isAddressEqual,
  keccak256,
  parseAbi,
  parseEventLogs,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { SEPOLIA_CHAIN_ID } from './chain.js';

const abi = parseAbi([
  'event Anchored(bytes32 indexed root)',
  'function publisher() view returns (address)',
  'function anchored(bytes32 root) view returns (bool)',
]);
const word = (value: string) =>
  typeof value === 'string' && /^0x[0-9a-f]{64}$/.test(value) && value !== zeroHash;

/** The verifier supplies these pins independently of the report or proof holder. */
export interface AuditDeployment {
  chainId: typeof SEPOLIA_CHAIN_ID;
  contract: Address;
  publisher: Address;
  runtimeHash: Hex;
}

export type AuditObservation =
  | { status: 'verified'; root: Hex; blockNumber: bigint; blockHash: Hex }
  | { status: 'pending' | 'invalid' | 'unavailable' };

/**
 * Read only public transaction evidence. A caller must still verify the signature,
 * audience and inclusion path locally. A historical observation cannot authorize work.
 */
export async function readAuditAnchor(
  client: PublicClient,
  deployment: AuditDeployment,
  transaction: Hex,
): Promise<AuditObservation> {
  const invalid = { status: 'invalid' } as const;
  try {
    const { chainId, contract, publisher, runtimeHash } = deployment;
    if (
      chainId !== SEPOLIA_CHAIN_ID ||
      client.ccipRead !== false ||
      !distinctAddresses([contract, publisher]) ||
      !word(runtimeHash) ||
      !word(transaction) ||
      (await client.getChainId()) !== chainId
    )
      return invalid;
    const receipt = await client.getTransactionReceipt({ hash: transaction });
    const { blockNumber, blockHash, logs } = receipt;
    if (
      receipt.transactionHash !== transaction ||
      receipt.status !== 'success' ||
      !receipt.to ||
      !isAddressEqual(receipt.to, contract) ||
      !isAddressEqual(receipt.from, publisher) ||
      !word(blockHash) ||
      blockNumber <= 0n ||
      logs.length !== 1
    )
      return invalid;
    const [log] = logs;
    if (
      !log ||
      log.removed ||
      !isAddressEqual(log.address, contract) ||
      log.transactionHash !== transaction ||
      log.blockHash !== blockHash ||
      log.blockNumber !== blockNumber ||
      log.data !== '0x' ||
      log.topics.length !== 2
    )
      return invalid;
    const [event] = parseEventLogs({ abi, logs, eventName: 'Anchored', strict: true });
    const root = event?.args.root;
    if (!root || !word(root)) return invalid;
    const finalized = await client.getBlock({ blockTag: 'finalized' });
    if (!finalized.hash || finalized.number === null) return { status: 'unavailable' };
    if (blockNumber > finalized.number) return { status: 'pending' };
    const at = { address: contract, abi, blockNumber };
    const [code, actual, recorded] = await Promise.all([
      client.getCode({ address: contract, blockNumber }),
      client.readContract({ ...at, functionName: 'publisher' }),
      client.readContract({ ...at, functionName: 'anchored', args: [root] }),
    ]);
    if (
      !code ||
      code === '0x' ||
      keccak256(code) !== runtimeHash ||
      !isAddressEqual(actual, publisher) ||
      recorded !== true
    )
      return invalid;
    const canonical = await client.getBlock({ blockNumber });
    if (
      canonical.number !== blockNumber ||
      canonical.hash !== blockHash ||
      (blockNumber === finalized.number && finalized.hash !== blockHash)
    )
      return { status: 'unavailable' };
    return { status: 'verified', root, blockNumber, blockHash };
  } catch {
    return { status: 'unavailable' };
  }
}
