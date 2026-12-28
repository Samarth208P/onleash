import { describe, expect, it, vi } from 'vitest';
import { zeroAddress, type PublicClient } from 'viem';
import { officialSepolia } from '../src/governed.js';
import { ONLEASH_SEPOLIA } from '../src/onleash.js';
import {
  checkIdentityDeployment,
  inspectIdentityDeploymentConfig,
  type IdentityDeploymentConfig,
} from '../src/readiness.js';

const settings: IdentityDeploymentConfig = {
  issuer: '0x1111111111111111111111111111111111111111',
  recordWriter: '0x2222222222222222222222222222222222222222',
  executor: '0x3333333333333333333333333333333333333333',
  broadcaster: '0x4444444444444444444444444444444444444444',
  recovery: '0x5555555555555555555555555555555555555555',
  receipt: '0x6666666666666666666666666666666666666666',
  receiptOrganizer: '0x7777777777777777777777777777777777777777',
  operator: '0x8888888888888888888888888888888888888888',
  maxFeePerGasWei: '10000000000',
};

function fixture(issuerRoles = 1n, sharedWriterRoles = 0n, extraGrant = 0n) {
  const chain = ONLEASH_SEPOLIA;
  const block = {
    number: 42n,
    hash: `0x${'a'.repeat(64)}`,
    timestamp: BigInt(Math.floor(Date.now() / 1000)),
  };
  const client = {
    ccipRead: false,
    getChainId: vi.fn(async () => 11155111),
    getBlockNumber: vi.fn(async () => block.number),
    getBlock: vi.fn(async () => block),
    getEnsAddress: vi.fn(async () => chain.owner),
    getCode: vi.fn(async () => '0x6000'),
    getStorageAt: vi.fn(
      async () => '0x0000000000000000000000007274e874ca62410a93bd8bf61c69d8045e399c02',
    ),
    getBalance: vi.fn(async () => 1n),
    readContract: vi.fn(
      async ({
        functionName,
        args,
        address,
      }: {
        functionName: string;
        args?: unknown[];
        address?: string;
      }) => {
        const all = BigInt('0x' + '1'.repeat(64));
        if (functionName === 'roleCount')
          return (
            all + (address === chain.parentRegistry ? issuerRoles : sharedWriterRoles) + extraGrant
          );
        if (functionName === 'roles') {
          if (args?.[1] === chain.owner) return all;
          if (address === chain.parentRegistry && args?.[1] === settings.issuer) return issuerRoles;
          if (address === chain.resolver && args?.[1] === settings.recordWriter)
            return sharedWriterRoles;
          return 0n;
        }
        if (functionName === 'isENSv2' || functionName === 'supportsInterface') return true;
        if (functionName === 'ROOT_REGISTRY') return chain.rootRegistry;
        if (functionName === 'getSubregistry' && args?.[0] === 'eth') return chain.ethRegistry;
        if (functionName === 'findResolver') return [chain.resolver, '0x', 0n];
        if (functionName === 'getOwner') return chain.owner;
        if (functionName === 'getExpiry') return chain.parentExpiry;
        if (functionName === 'getResolver') return chain.resolver;
        if (functionName === 'getSubregistry') return chain.parentRegistry;
        if (functionName === 'verifyContract')
          return args?.[0] === chain.resolver
            ? chain.resolverImplementation
            : chain.registryImplementation;
        if (functionName === 'implementation') return officialSepolia().implementation;
        if (functionName === 'organizer') return settings.receiptOrganizer;
        throw Error('Unexpected read');
      },
    ),
  };
  return { client, block };
}

describe('identity deployment preflight', () => {
  it('reports missing configuration without echoing unknown or invalid secret values', async () => {
    const report = await checkIdentityDeployment({ config: { issuer: 'secret-value' } });
    expect(report.status).toBe('blocked');
    expect(report.checks.find((check) => check.id === 'network.rpc')?.status).toBe('unavailable');
    expect(JSON.stringify(report)).not.toContain('secret-value');
  });

  it('rejects zero addresses, reused account authorities, parent administrators and invalid fee caps', () => {
    const checks = inspectIdentityDeploymentConfig({
      ...settings,
      executor: settings.operator,
      issuer: ONLEASH_SEPOLIA.owner,
      receipt: zeroAddress,
      maxFeePerGasWei: '-1',
    });
    for (const id of [
      'config.account_roles',
      'config.parent_isolation',
      'config.receipt',
      'config.fee_cap',
    ])
      expect(checks.find((check) => check.id === id)?.status).toBe('blocked');
    expect(
      inspectIdentityDeploymentConfig({ ...settings, operator: ONLEASH_SEPOLIA.owner }).find(
        (check) => check.id === 'config.parent_isolation',
      )?.status,
    ).toBe('blocked');
  });

  it('separates publishing, recovery, receipt and administrative authorities', () => {
    for (const change of [
      { issuer: settings.recordWriter },
      { receiptOrganizer: settings.recovery },
      { receipt: settings.operator },
      { recordWriter: settings.broadcaster },
      { receiptOrganizer: ONLEASH_SEPOLIA.owner },
      { issuer: '0xaC49EeFEa07120894BC8A5f42472183245f1305e' },
    ])
      expect(
        inspectIdentityDeploymentConfig({ ...settings, ...change }).some(
          (check) => check.status === 'blocked',
        ),
      ).toBe(true);
  });
  it('omits balance reads in the public view without certifying full readiness', async () => {
    const { client } = fixture();
    const report = await checkIdentityDeployment({
      config: settings,
      client: client as unknown as PublicClient,
      skipBalances: true,
    });
    expect(client.getBalance).not.toHaveBeenCalled();
    expect(report.checks.some((check) => check.id.startsWith('network.funds.'))).toBe(false);
    expect(report.status).toBe('unavailable');
  });
  it('pins all contract, code and balance reads to the observed block and never claims qualification', async () => {
    const { client } = fixture();
    const report = await checkIdentityDeployment({
      config: settings,
      client: client as unknown as PublicClient,
    });
    expect(report.status).toBe('observed');
    expect(report.scope).toBe('deployment_prerequisites');
    expect(report.checks.every((check) => check.status === 'passed')).toBe(true);
    expect(report.limitations.join(' ')).toContain('not proof of a published agent');
    expect(Date.parse(report.expires_at) - Date.parse(report.observed_at)).toBe(300_000);
    for (const method of [
      client.readContract,
      client.getStorageAt,
      client.getCode,
      client.getBalance,
    ])
      for (const call of method.mock.calls) expect(call[0]).toHaveProperty('blockNumber', 42n);
  });

  it('keeps a verified parent separate from missing or overbroad operational grants', async () => {
    for (const { client } of [fixture(0n), fixture(17n), fixture(1n, 16n), fixture(1n, 0n, 1n)]) {
      const report = await checkIdentityDeployment({
        config: settings,
        client: client as unknown as PublicClient,
      });
      expect(report.checks.find((c) => c.id === 'network.ens_parent')?.status).toBe('passed');
      expect(report.checks.find((c) => c.id === 'network.ens_permissions')?.status).toBe('blocked');
      expect(report.status).toBe('blocked');
    }
  });
  it('fails closed on an unexpected network without reading contracts', async () => {
    const { client } = fixture();
    client.getChainId.mockResolvedValue(1);
    const report = await checkIdentityDeployment({
      config: settings,
      client: client as unknown as PublicClient,
    });
    expect(report.status).toBe('blocked');
    expect(client.readContract).not.toHaveBeenCalled();
  });

  it('rejects stale snapshots rather than refreshing their evidence timestamps', async () => {
    const { client, block } = fixture();
    block.timestamp -= 1000n;
    const report = await checkIdentityDeployment({
      config: settings,
      client: client as unknown as PublicClient,
    });
    expect(report.status).toBe('unavailable');
    expect(client.readContract).not.toHaveBeenCalled();
  });

  it('blocks changed upstream implementations and unfunded sender accounts', async () => {
    const { client } = fixture();
    client.getStorageAt.mockResolvedValue(`0x${'0'.repeat(64)}`);
    client.getBalance.mockResolvedValue(0n);
    const report = await checkIdentityDeployment({
      config: settings,
      client: client as unknown as PublicClient,
    });
    expect(report.checks.find((check) => check.id === 'network.identity_registry')?.status).toBe(
      'blocked',
    );
    expect(report.checks.find((check) => check.id === 'network.funds.issuer')?.status).toBe(
      'blocked',
    );
  });

  it('does not accept a receipt contract without deployed code', async () => {
    const { client } = fixture();
    client.getCode.mockImplementation(async (...args: unknown[]) =>
      (args[0] as { address: string }).address === settings.receipt ? '0x' : '0x6000',
    );
    const report = await checkIdentityDeployment({
      config: settings,
      client: client as unknown as PublicClient,
    });
    expect(report.checks.find((check) => check.id === 'network.receipt')?.status).toBe('blocked');
  });

  it('does not reveal RPC error contents', async () => {
    const { client } = fixture();
    client.getCode.mockRejectedValue(Error('https://provider.example/secret-token'));
    const report = await checkIdentityDeployment({
      config: settings,
      client: client as unknown as PublicClient,
    });
    expect(report.status).toBe('unavailable');
    expect(JSON.stringify(report)).not.toContain('secret-token');
  });

  it('invalidates every network observation when the sampled block was replaced', async () => {
    const { client, block } = fixture();
    client.getBlock
      .mockResolvedValueOnce(block)
      .mockResolvedValue({ ...block, hash: `0x${'b'.repeat(64)}` });
    const report = await checkIdentityDeployment({
      config: settings,
      client: client as unknown as PublicClient,
    });
    expect(report.status).toBe('unavailable');
    expect(
      report.checks
        .filter((check) => check.scope === 'network')
        .every((check) => check.status === 'unavailable'),
    ).toBe(true);
  });
});
