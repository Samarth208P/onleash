import { describe, expect, it, vi } from 'vitest';
import { keccak256, toHex, zeroAddress, zeroHash, type PublicClient } from 'viem';
import { readAuditAnchor } from '../src/audit-anchor.js';

const contract = '0x1111111111111111111111111111111111111111';
const publisher = '0x2222222222222222222222222222222222222222';
const pins = { chainId: 11155111, contract, publisher, runtimeHash: keccak256('0x6000') } as const;
const hash = keccak256(toHex('public transaction'));
const root = keccak256(toHex('public root'));
const blockHash = keccak256(toHex('canonical'));

function fixture() {
  const log = {
    address: contract,
    blockHash,
    blockNumber: 8n,
    transactionHash: hash,
    topics: [keccak256(toHex('Anchored(bytes32)')), root],
    data: '0x',
    removed: false,
  };
  const receipt = {
    to: contract,
    from: publisher,
    status: 'success',
    transactionHash: hash,
    blockHash,
    blockNumber: 8n,
    logs: [log],
  };
  const client = {
    ccipRead: false,
    getChainId: vi.fn(async () => 11155111),
    getBlock: vi.fn(async ({ blockNumber }: { blockNumber?: bigint }) => ({
      number: blockNumber ?? 9n,
      hash: blockHash,
    })),
    getTransactionReceipt: vi.fn(async () => receipt),
    getCode: vi.fn(async () => '0x6000'),
    readContract: vi.fn(
      async ({ functionName }: { functionName: string }): Promise<string | boolean> =>
        functionName === 'publisher' ? publisher : true,
    ),
  };
  const read = () => readAuditAnchor(client as unknown as PublicClient, pins, hash);
  return { client, log, receipt, read };
}
describe('finalized audit anchors', () => {
  it('extracts the root from a finalized event on the pinned runtime', async () => {
    const { client, read } = fixture();
    expect(await read()).toEqual({ status: 'verified', root, blockNumber: 8n, blockHash });
    expect(client.getBlock).toHaveBeenCalledWith({ blockTag: 'finalized' });
    expect(client.getCode).toHaveBeenCalledWith({ address: contract, blockNumber: 8n });
    for (const [call] of client.readContract.mock.calls)
      expect(call).toMatchObject({ address: contract, blockNumber: 8n });
  });
  it('does not use an unfinalized receipt', async () => {
    const { client, read } = fixture();
    client.getBlock.mockResolvedValueOnce({ number: 7n, hash: blockHash });
    expect(await read()).toEqual({ status: 'pending' });
    expect(client.readContract).not.toHaveBeenCalled();
  });
  it('rejects substituted or reverted receipts and unrelated events', async () => {
    for (const change of [
      { to: publisher },
      { from: contract },
      { status: 'reverted' },
      { transactionHash: zeroHash },
      { logs: [] },
    ]) {
      const { receipt, read } = fixture();
      Object.assign(receipt, change);
      expect(await read()).toEqual({ status: 'invalid' });
    }
    for (const change of [
      { address: zeroAddress },
      { removed: true },
      { blockNumber: 7n },
      { topics: [hash, root] },
      { data: '0xff' },
    ]) {
      const { log, read } = fixture();
      Object.assign(log, change);
      expect(await read()).toEqual({ status: 'invalid' });
    }
  });
  it('rejects unexpected chain, CCIP, bytecode, publisher and missing state', async () => {
    for (const mutate of [
      (c: ReturnType<typeof fixture>['client']) => c.getChainId.mockResolvedValue(1),
      (c: ReturnType<typeof fixture>['client']) => {
        c.ccipRead = true;
      },
      (c: ReturnType<typeof fixture>['client']) => c.getCode.mockResolvedValue('0x6001'),
      (c: ReturnType<typeof fixture>['client']) => c.readContract.mockResolvedValueOnce(contract),
      (c: ReturnType<typeof fixture>['client']) =>
        c.readContract.mockResolvedValueOnce(publisher).mockResolvedValueOnce(false),
    ]) {
      const { client, read } = fixture();
      mutate(client);
      expect(await read()).toEqual({ status: 'invalid' });
    }
  });
  it('withholds a replaced block and redacts RPC failures', async () => {
    const { client, read } = fixture();
    client.getBlock.mockResolvedValue({ number: 8n, hash: root });
    expect(await read()).toEqual({ status: 'unavailable' });
    client.getTransactionReceipt.mockRejectedValue(Error('operator-private-rpc'));
    expect(await read()).toEqual({ status: 'unavailable' });
  });
});
