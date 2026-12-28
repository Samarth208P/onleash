import { describe, expect, it, vi } from 'vitest';
import { chainPrivacy, newChainOpening, publicRegistration } from '../src/privacy.js';
import { onleashRequestResolver } from '../src/resolver.js';
import { zeroAddress, type PublicClient } from 'viem';
import { RETIRED_SEPOLIA_ENS as retired } from '../src/deployment.js';
import {
  ONLEASH_SEPOLIA as config,
  onleashIdentityConfig,
  resolveOnleashIdentity,
  verifyOnleashDiscovery,
  verifyOnleashParent,
} from '../src/onleash.js';

function fixture(
  options: {
    expired?: boolean;
    changedPointer?: boolean;
    outage?: boolean;
    differentOwner?: boolean;
    replacedChildResolver?: boolean;
    root?: string;
    eth?: string;
    emptyParent?: boolean;
    routedResolver?: string;
  } = {},
) {
  const client = {
    ccipRead: false,
    getChainId: vi.fn(async () => 11155111),
    getBlockNumber: vi.fn(async () => 42n),
    getBlock: vi.fn(async () => ({
      timestamp: BigInt(Math.floor(Date.now() / 1000)),
      hash: '0x' + 'a'.repeat(64),
    })),
    getEnsAddress: vi.fn(async () => config.owner),
    getEnsText: vi.fn(async ({ key }: { key: string }): Promise<string | null> => {
      if (key === 'agent-endpoint[a2a]') return agent.endpoint;
      if (key.startsWith('agent-registration[')) return '1';
      return JSON.stringify({
        name: agent.ens,
        registry: `eip155:11155111:${agent.registry.address}`,
        agent_id: '1',
      });
    }),
    readContract: vi.fn(
      async ({
        address,
        functionName,
        args,
      }: {
        address: string;
        functionName: string;
        args: unknown[];
      }) => {
        if (options.outage) throw new Error('RPC secret must not escape');
        if (functionName === 'tokenURI') return tokenUri();
        if (functionName === 'isENSv2') return true;
        if (functionName === 'ROOT_REGISTRY') return options.root ?? config.rootRegistry;
        if (functionName === 'getSubregistry' && args[0] === 'eth')
          return options.eth ?? config.ethRegistry;
        if (functionName === 'findResolver')
          return [options.routedResolver ?? config.resolver, '0x', 0n];
        if (address === retired.ethRegistry && options.emptyParent)
          return functionName === 'getExpiry' ? 0n : zeroAddress;
        if (functionName === 'getOwner')
          return address === config.parentRegistry ? config.factory : config.owner;
        if (functionName === 'ownerOf')
          return options.differentOwner ? config.owner : config.factory;
        if (functionName === 'getExpiry') return options.expired ? 1n : config.parentExpiry;
        if (functionName === 'getResolver')
          return options.replacedChildResolver && address === config.parentRegistry
            ? config.factory
            : config.resolver;
        if (functionName === 'getSubregistry')
          return options.changedPointer ? config.owner : config.parentRegistry;
        if (functionName === 'verifyContract')
          return args[0] === config.resolver
            ? config.resolverImplementation
            : config.registryImplementation;
        throw new Error(`Unexpected ${address} ${functionName}`);
      },
    ),
  };
  return client;
}
const agent = {
  id: 'agent',
  mode: 'connected' as const,
  ens: 'atlas.onleash.eth',
  endpoint: 'https://agent.example',
  wallets: [],
  registry: {
    chain_id: 11155111,
    standard: 'ERC-8004' as const,
    address: config.identityRegistry,
    agent_id: '1',
  },
};

function tokenUri(overrides = {}) {
  const document = {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: agent.ens,
    active: true,
    services: [
      { name: 'ENS', endpoint: agent.ens },
      { name: 'A2A', endpoint: agent.endpoint },
    ],
    ...overrides,
  };
  return 'data:application/json;base64,' + Buffer.from(JSON.stringify(document)).toString('base64');
}
describe('live onleash configuration and discovery boundary', () => {
  it('verifies the private binding without serving endpoint or roles in discovery', async () => {
    const requestId = '12345678-1234-4234-8234-123456789abc',
      opening = newChainOpening();
    const privacy = chainPrivacy(requestId, opening);
    const name = privacy.label + '.onleash.eth',
      resolver = onleashRequestResolver(privacy.identityId).address;
    const privateAgent = { ...agent, ens: name },
      commitment = privacy.agentCommitment(privateAgent);
    const c = fixture(),
      client = c as unknown as PublicClient;
    const read = c.readContract.getMockImplementation()!;
    c.readContract.mockImplementation(async (arg) => {
      if (arg.functionName === 'getResolver' && arg.address === config.parentRegistry)
        return resolver;
      if (arg.functionName === 'verifyContract' && arg.args[0] === resolver)
        return config.resolverImplementation;
      if (arg.functionName === 'tokenURI') return tokenUri(publicRegistration(name, commitment));
      return read(arg);
    });
    c.getEnsText.mockImplementation(async ({ key }) =>
      key === 'agent-context'
        ? JSON.stringify({
            name,
            registry: 'eip155:11155111:' + agent.registry.address,
            agent_id: '1',
            commitment,
          })
        : key === 'agent-endpoint[a2a]'
          ? null
          : '1',
    );
    const found = await resolveOnleashIdentity(client, name);
    expect(found.identity).toEqual({
      name,
      registry: agent.registry,
      owner: config.factory,
      commitment,
    });
    expect(
      (await verifyOnleashDiscovery(client, privateAgent, { requestId, opening })).result,
    ).toBe('verified');
    for (const binding of [undefined, { requestId, opening: newChainOpening() }])
      expect((await verifyOnleashDiscovery(client, privateAgent, binding)).result).toBe('failed');
    expect(
      (
        await verifyOnleashDiscovery(
          client,
          { ...privateAgent, endpoint: 'https://other.example' },
          { requestId, opening },
        )
      ).result,
    ).toBe('failed');
    const text = c.getEnsText.getMockImplementation()!;
    c.getEnsText.mockImplementation(async (arg) =>
      arg.key === 'agent-endpoint[a2a]' ? agent.endpoint : text(arg),
    );
    expect((await resolveOnleashIdentity(client, name)).identity).toBeUndefined();
  });
  it('reads ownership, routing, expiry and provenance at one block', async () => {
    const client = fixture();
    expect((await verifyOnleashParent(client as unknown as PublicClient)).result).toBe('verified');
    for (const [call] of client.readContract.mock.calls)
      expect(call).toHaveProperty('blockNumber', 42n);
  });
  it('blocks a rollback to the retired route even with matching records before child lookup', async () => {
    for (const emptyParent of [true, false]) {
      const c = fixture({ root: retired.rootRegistry, eth: retired.ethRegistry, emptyParent });
      const client = c as unknown as PublicClient;
      const reason = emptyParent
        ? 'ens_registry_changed_parent_unregistered'
        : 'ens_registry_changed_review_required';
      expect(await verifyOnleashParent(client)).toMatchObject({
        result: 'failed',
        detail: { reason },
      });
      expect((await resolveOnleashIdentity(client, agent.ens)).outcome.detail).toEqual({ reason });
      expect(c.getEnsText).not.toHaveBeenCalled();
      expect(c.getEnsAddress).not.toHaveBeenCalled();
      for (const [call] of c.readContract.mock.calls) {
        expect(call.address).not.toBe(config.parentRegistry);
        expect(call.args ?? []).not.toContain('atlas');
      }
    }
  });
  it('never follows an unrecognized root or .eth registry', async () => {
    for (const options of [{ root: config.factory }, { eth: config.factory }]) {
      const c = fixture(options);
      expect((await verifyOnleashParent(c as unknown as PublicClient)).result).toBe('failed');
      expect(c.readContract.mock.calls.some(([call]) => call.address === config.factory)).toBe(
        false,
      );
    }
  });
  it('rejects a stale or replaced block', async () => {
    for (const timestamp of [1n, BigInt(Math.floor(Date.now() / 1000))]) {
      const c = fixture();
      c.getBlock.mockResolvedValueOnce({ timestamp, hash: '0x' + 'b'.repeat(64) });
      expect((await verifyOnleashParent(c as unknown as PublicClient)).result).toBe('unavailable');
    }
  });
  it('fails on expired parents or replaced registry and resolver routes', async () => {
    for (const options of [
      { expired: true },
      { changedPointer: true },
      { routedResolver: config.factory },
    ])
      expect((await verifyOnleashParent(fixture(options) as unknown as PublicClient)).result).toBe(
        'failed',
      );
  });
  it('keeps wrong chains and RPC outages unavailable without exposing provider errors', async () => {
    const client = fixture();
    client.getChainId.mockResolvedValue(1);
    expect((await verifyOnleashParent(client as unknown as PublicClient)).result).toBe(
      'unavailable',
    );
    expect(client.readContract).not.toHaveBeenCalled();
    const outcome = await verifyOnleashParent(fixture({ outage: true }) as unknown as PublicClient);
    expect(outcome.result).toBe('unavailable');
    expect(JSON.stringify(outcome)).not.toContain('secret');
  });
  it('verifies matching discovery and rejects another namespace before RPC reads', async () => {
    const client = fixture();
    expect((await verifyOnleashDiscovery(client as unknown as PublicClient, agent)).result).toBe(
      'verified',
    );
    client.getChainId.mockClear();
    for (const name of [
      '',
      '.',
      'atlas.other.eth',
      'atlas.onleash.eth.evil',
      'deep.atlas.onleash.eth',
    ])
      expect(
        (await verifyOnleashDiscovery(client as unknown as PublicClient, { ...agent, ens: name }))
          .result,
      ).toBe('failed');
    expect(client.getChainId).not.toHaveBeenCalled();
  });
  it('rejects a changed child resolver even when its text records match', async () => {
    const found = await resolveOnleashIdentity(
      fixture({ replacedChildResolver: true }) as unknown as PublicClient,
      agent.ens,
    );
    expect(found.outcome.result).toBe('failed');
    expect(found.identity).toBeUndefined();
  });
  it('does not treat an uppercase-only legacy endpoint as ENSIP-26 discovery', async () => {
    const client = fixture();
    const read = client.getEnsText.getMockImplementation()!;
    client.getEnsText.mockImplementation(async (input) =>
      input.key === 'agent-endpoint[a2a]' ? null : read(input),
    );
    const found = await resolveOnleashIdentity(client as unknown as PublicClient, agent.ens);
    expect(found.outcome.result).toBe('failed');
    expect(found.identity).toBeUndefined();
  });
  it('checks the child owner against the official identity token owner', async () => {
    expect(
      (
        await verifyOnleashDiscovery(
          fixture({ differentOwner: true }) as unknown as PublicClient,
          agent,
        )
      ).result,
    ).toBe('failed');
    expect(
      (
        await verifyOnleashDiscovery(fixture() as unknown as PublicClient, {
          ...agent,
          registry: { ...agent.registry, address: config.factory },
        })
      ).result,
    ).toBe('failed');
  });
  it('fails changed endpoint/context records instead of trusting supplied agent claims', async () => {
    const client = fixture();
    client.getEnsText.mockResolvedValue('https://unexpected.example');
    expect((await verifyOnleashDiscovery(client as unknown as PublicClient, agent)).result).toBe(
      'failed',
    );
  });
  it('discovers an identity from the ENS name alone, reading all records at one block', async () => {
    const client = fixture();
    const found = await resolveOnleashIdentity(
      client as unknown as PublicClient,
      'ATLAS.onleash.eth',
    );
    expect(found.identity).toEqual({
      name: agent.ens,
      owner: config.factory,
      endpoint: agent.endpoint,
      registry: agent.registry,
    });
    expect(found.outcome.evidence).toEqual([{ kind: 'block', ref: 'eip155:11155111:42' }]);
    for (const [call] of [...client.readContract.mock.calls, ...client.getEnsText.mock.calls])
      expect(call).toHaveProperty('blockNumber', 42n);
  });
  it('refuses an empty binding, oversized context, malformed token ID, changed metadata and external token URIs', async () => {
    for (const change of [
      'no_binding',
      'oversized',
      'token_id',
      'external_uri',
      'metadata',
      'duplicate_services',
      'mismatched_account',
    ]) {
      const client = fixture();
      const read = client.readContract.getMockImplementation()!;
      const text = client.getEnsText.getMockImplementation()!;
      client.readContract.mockImplementation(async (arg) => {
        if (arg.functionName === 'tokenURI') {
          if (change === 'external_uri') return 'https://agent.example/token';
          if (change === 'metadata') return tokenUri({ active: false });
          if (change === 'duplicate_services')
            return tokenUri({
              services: [
                { name: 'ENS', endpoint: agent.ens },
                { name: 'A2A', endpoint: agent.endpoint },
                { name: 'A2A', endpoint: 'https://other.example' },
              ],
            });
        }
        return read(arg);
      });
      client.getEnsText.mockImplementation(async (arg) => {
        if (arg.key.startsWith('agent-registration') && change === 'no_binding') return '';
        if (arg.key === 'agent-context') {
          if (change === 'oversized') return ' '.repeat(4097);
          const context = JSON.parse((await text(arg))!);
          if (change === 'token_id') context.agent_id = (1n << 256n).toString();
          if (change === 'mismatched_account')
            context.governed_account = {
              chain_id: 11155111,
              operator: config.factory,
              address: config.resolver,
              executor: config.owner,
              broadcaster: config.parentRegistry,
              recovery: config.ethRegistry,
            };
          return JSON.stringify(context);
        }
        return text(arg);
      });
      const found = await resolveOnleashIdentity(client as unknown as PublicClient, agent.ens);
      expect(found.identity, change).toBeUndefined();
      expect(found.outcome.result, change).toBe('failed');
    }
  });
  it('caps approved publication configuration at the real parent lifetime', () => {
    const authorities = {
      operator: config.factory,
      issuer: config.ethRegistry,
      recordWriter: config.resolver,
    };
    expect(onleashIdentityConfig(config.factory, 1900000000n, authorities)).toMatchObject(
      authorities,
    );
    expect(
      onleashIdentityConfig(agent.registry.address as `0x${string}`, 1900000000n, authorities)
        .parentRegistry,
    ).toBe(config.parentRegistry);
    expect(() =>
      onleashIdentityConfig(
        agent.registry.address as `0x${string}`,
        config.parentExpiry + 1n,
        authorities,
      ),
    ).toThrow('outlives');
  });
});
