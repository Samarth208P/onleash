import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { encodeAbiParameters, encodeEventTopics, type PublicClient, type Hex } from 'viem';
import { GUARD_CONTROLLER_FUNCTION_SELECTORS } from '@bloxchain/sdk';
import {
  confirmIntent,
  identityPublication,
  identityRegistryAbi,
  type TransactionIntent,
  registryVerificationKey,
  registerIdentity,
  verifyIdentity,
  type IdentityConfig,
  type TransactionExecutor,
} from '../src/chain.js';
import {
  accountPolicyDigest,
  matchesReceiptPermissions,
  RECEIPT_SELECTOR,
  officialSepolia,
} from '../src/governed.js';

const opening = 'ab'.repeat(32);
const operator = '0x1111111111111111111111111111111111111111';
const registry = '0x2222222222222222222222222222222222222222';
const config: IdentityConfig = {
  operator,
  issuer: '0x6666666666666666666666666666666666666666',
  recordWriter: '0x7777777777777777777777777777777777777777',
  registry,
  resolver: '0x3333333333333333333333333333333333333333',
  parentRegistry: '0x4444444444444444444444444444444444444444',
  universalResolver: '0x5555555555555555555555555555555555555555',
  parentName: 'leash.eth',
  nameExpiry: 2_000_000_000n,
};
describe('identity publication and current chain evidence', () => {
  it('uses the ERC-7930 registry address in ENSIP-25 keys', () => {
    expect(registryVerificationKey(1, registry, '42')).toBe(
      `agent-registration[0x00010000010114${registry.slice(2)}][42]`,
    );
    expect(registryVerificationKey(11155111, registry, '42')).toContain('0001000003aa36a714');
    expect(() => registryVerificationKey(1, registry, '42][evil')).toThrow();
  });
  it('binds approval to public metadata, roles, destinations and expiry, excluding secrets', async () => {
    const id = randomUUID();
    const agent = {
      id,
      mode: 'provisioned' as const,
      endpoint: 'https://agent.example',
      signing_key: 'unpublished signing key',
      wallets: [],
      governed_account: {
        chain_id: 11155111 as const,
        address: config.universalResolver,
        operator,
        executor: registry,
        broadcaster: config.resolver,
        recovery: config.parentRegistry,
      },
    };
    const original = identityPublication(id, agent, config, opening);
    for (const role of ['issuer', 'recordWriter'] as const) {
      for (const collision of [operator, agent.governed_account.executor])
        expect(() =>
          identityPublication(id, agent, { ...config, [role]: collision }, opening),
        ).toThrow('separate');
      expect(
        identityPublication(
          id,
          agent,
          { ...config, [role]: '0x8888888888888888888888888888888888888888' },
          opening,
        ).approvalDigest,
      ).not.toBe(original.approvalDigest);
    }
    const { operator: owner, ...roles } = agent.governed_account;
    expect(
      identityPublication(
        id,
        {
          ...agent,
          governed_account: { ...roles, operator: owner },
        },
        config,
        opening,
      ),
    ).toEqual(original);
    expect(JSON.stringify(original.metadata)).not.toContain('unpublished');
    expect(
      identityPublication(id, { ...agent, endpoint: 'https://changed.example' }, config, opening)
        .approvalDigest,
    ).not.toBe(original.approvalDigest);
    expect(
      identityPublication(id, agent, { ...config, nameExpiry: config.nameExpiry + 1n }, opening)
        .approvalDigest,
    ).not.toBe(original.approvalDigest);
    const execute = Object.assign(vi.fn(), { resume: vi.fn() }) as unknown as TransactionExecutor;
    await expect(
      registerIdentity({
        requestId: id,
        agent,
        config,
        opening: 'cc'.repeat(32),
        approvedPublicationDigest: original.approvalDigest,
        client: { ccipRead: false } as PublicClient,
        execute,
      }),
    ).rejects.toThrow('approval');
    expect(execute).not.toHaveBeenCalled();
  });
  it('dispatches mint, issuance and records to their designated senders', async () => {
    const id = randomUUID();
    const agent = {
      id,
      mode: 'provisioned' as const,
      endpoint: 'https://agent.example',
      wallets: [],
    };
    const publication = identityPublication(id, agent, config, opening);
    const intents: TransactionIntent[] = [];
    const hash = ('0x' + 'ab'.repeat(32)) as Hex;
    const execute = Object.assign(
      async (intent: TransactionIntent) => {
        intents.push(intent);
        return hash;
      },
      { resume: vi.fn() },
    );
    const last = () => intents[intents.length - 1]!;
    const client = {
      ccipRead: false,
      simulateContract: vi.fn(async () => ({ result: 1n })),
      getChainId: async () => 11155111,
      getBlockNumber: async () => 7n,
      getBlock: async () => ({ timestamp: config.nameExpiry - 1000n }),
      getTransaction: async () => ({
        from: last().sender,
        to: last().to,
        input: last().data,
        value: 0n,
      }),
      waitForTransactionReceipt: async () => ({
        status: 'success',
        transactionHash: hash,
        logs: [
          {
            address: registry,
            topics: encodeEventTopics({
              abi: identityRegistryAbi,
              eventName: 'Registered',
              args: { agentId: 1n, owner: operator },
            }),
            data: encodeAbiParameters([{ type: 'string' }], [publication.uri]),
          },
        ],
      }),
      readContract: async ({ functionName }: { functionName: string }) =>
        (
          ({
            isENSv2: true,
            ownerOf: operator,
            getOwner: operator,
            tokenURI: publication.uri,
            getExpiry: config.nameExpiry,
            getResolver: config.resolver,
          }) as Record<string, unknown>
        )[functionName],
      getEnsText: async ({ key }: { key: string }) =>
        key.startsWith('agent-registration')
          ? '1'
          : key === 'agent-context'
            ? JSON.stringify({
                name: publication.name,
                registry: `eip155:11155111:${registry}`,
                agent_id: '1',
                commitment: publication.metadata.commitment,
              })
            : null,
    } as unknown as PublicClient;
    const result = await registerIdentity({
      requestId: id,
      agent,
      config,
      opening,
      approvedPublicationDigest: publication.approvalDigest,
      client,
      execute,
    });
    expect(
      vi
        .mocked(client.simulateContract)
        .mock.calls.map(([{ account, address, blockNumber }]) => [account, address, blockNumber]),
    ).toEqual([
      [operator, registry, 7n],
      [config.issuer, config.parentRegistry, 7n],
      ...Array.from({ length: 2 }, () => [config.recordWriter, config.resolver, 7n]),
    ]);
    expect(intents.map(({ sender, to }) => [sender, to])).toEqual([
      [operator, registry],
      [config.issuer, config.parentRegistry],
      ...Array.from({ length: 2 }, () => [config.recordWriter, config.resolver]),
    ]);
    expect(result.ens_binding.result).toBe('verified');
    expect(result.ens_resolution.result).toBe('verified');
    const publicData = intents
      .map((i) => Buffer.from(i.data.slice(2), 'hex').toString('utf8'))
      .join('');
    for (const secret of [
      agent.endpoint,
      id,
      id.replaceAll('-', ''),
      opening,
      'agent-endpoint[a2a]',
    ])
      expect(publicData).not.toContain(secret);
    expect(JSON.parse(Buffer.from(publication.uri.split(',')[1]!, 'base64').toString())).toEqual({
      type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
      name: publication.name,
      description: 'Onleash agent',
      services: [{ name: 'ENS', endpoint: publication.name }],
      active: true,
      x402Support: false,
      commitment: publication.metadata.commitment,
    });
  });
  it.each([config.issuer, config.recordWriter])(
    'refuses to sign any transaction when preflight fails for %s',
    async (signer) => {
      const requestId = randomUUID();
      const agent = {
        id: requestId,
        mode: 'provisioned' as const,
        endpoint: 'https://agent.example',
        wallets: [],
      };
      const publication = identityPublication(requestId, agent, config, opening);
      const execute = Object.assign(vi.fn(), { resume: vi.fn() });
      const client = {
        ccipRead: false,
        getChainId: async () => 11155111,
        getBlockNumber: async () => 42n,
        readContract: async () => true,
        getBlock: async () => ({ timestamp: config.nameExpiry - 1000n }),
        simulateContract: async ({ account }: { account: string }) => {
          if (account === signer) throw new Error('grant missing');
          return { result: 1n };
        },
      } as unknown as PublicClient;
      await expect(
        registerIdentity({
          requestId,
          agent,
          config,
          opening,
          approvedPublicationDigest: publication.approvalDigest,
          execute,
          client,
        }),
      ).rejects.toThrow('grant missing');
      expect(execute).not.toHaveBeenCalled();
    },
  );
  it('rejects a replaced transaction receipt before accepting its registration event', async () => {
    const hash = ('0x' + 'aa'.repeat(32)) as Hex;
    const execute = Object.assign(
      vi.fn(async () => hash),
      { resume: vi.fn() },
    );
    const client = {
      getChainId: async () => 11155111,
      waitForTransactionReceipt: async () => ({
        status: 'success',
        transactionHash: '0x' + 'bb'.repeat(32),
      }),
    } as unknown as PublicClient;
    await expect(
      confirmIntent(client, execute, {
        chain_id: 11155111,
        operation_id: 'op',
        sender: operator,
        to: registry,
        data: '0x',
        value: 0n,
        authorization_digest: hash,
      }),
    ).rejects.toThrow('receipt');
  });
  it('requires owner/URI binding and resolves the endpoint freshly, with outage kept unavailable', async () => {
    const agent = {
      id: randomUUID(),
      mode: 'provisioned' as const,
      endpoint: 'https://agent.example',
      ens: 'agent.leash.eth',
      wallets: [],
      registry: {
        chain_id: 11155111,
        standard: 'ERC-8004' as const,
        address: registry,
        agent_id: '7',
      },
    };
    let owner = operator;
    let endpoint = agent.endpoint;
    let expiry = config.nameExpiry;
    const client = {
      ccipRead: false,
      getChainId: vi.fn(async () => 11155111),
      getBlockNumber: vi.fn(async () => 42n),
      getBlock: vi.fn(async () => ({ timestamp: 100n })),
      readContract: vi.fn(async ({ functionName }: { functionName: string }) =>
        functionName === 'isENSv2'
          ? true
          : functionName === 'ownerOf' || functionName === 'getOwner'
            ? owner
            : functionName === 'getExpiry'
              ? expiry
              : functionName === 'getResolver'
                ? config.resolver
                : 'approved-uri',
      ),
      getEnsText: vi.fn(async ({ key }: { key: string }) =>
        key.startsWith('agent-registration')
          ? 'attested'
          : key === 'agent-context'
            ? JSON.stringify({
                agent_id: '7',
                registry: `eip155:11155111:${registry}`,
                name: agent.ens,
              })
            : endpoint,
      ),
    } as unknown as PublicClient;
    expect(
      (await verifyIdentity({ client, agent, config, expectedUri: 'approved-uri' })).ens_binding
        .result,
    ).toBe('verified');
    for (const ens of ['agent.other.eth', 'nested.agent.leash.eth']) {
      const observed = await verifyIdentity({
        client,
        agent: { ...agent, ens },
        config,
        expectedUri: 'approved-uri',
      });
      expect(observed.ens_binding.result).toBe('failed');
      expect(observed.ens_resolution.result).toBe('failed');
    }
    expiry -= 1n;
    expect(
      (await verifyIdentity({ client, agent, config, expectedUri: 'approved-uri' })).ens_binding
        .result,
    ).toBe('failed');
    expiry = config.nameExpiry;
    owner = registry;
    expect(
      (await verifyIdentity({ client, agent, config, expectedUri: 'approved-uri' })).ens_binding
        .result,
    ).toBe('failed');
    endpoint = 'https://attacker.example';
    expect(
      (await verifyIdentity({ client, agent, config, expectedUri: 'approved-uri' })).ens_resolution
        .result,
    ).toBe('failed');
    vi.mocked(client.getChainId).mockRejectedValueOnce(new Error('RPC offline'));
    expect(
      (await verifyIdentity({ client, agent, config, expectedUri: 'approved-uri' })).ens_binding
        .result,
    ).toBe('unavailable');
  });
});
describe('Bloxchain policy constraints', () => {
  it('uses the pinned official Sepolia factory and network gas overlay', () => {
    const deployment = officialSepolia();
    expect(deployment.network.chainId).toBe(11155111);
    expect(deployment.factory.toLowerCase()).toBe('0xd0b7fb73518a6f02a06213c909ecb9f410c48da8');
    expect(deployment.gas).toBe(100_000_000n);
    expect(deployment.factory).not.toBe(deployment.implementation);
  });
  it('rejects privilege expansion, missing grants, and sign/broadcast role collapse', () => {
    const grants = [
      RECEIPT_SELECTOR,
      GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
    ].map((functionSelector) => ({
      functionSelector,
      grantedActionsBitmap: 8,
      handlerForSelectors: [RECEIPT_SELECTOR],
    }));
    expect(matchesReceiptPermissions(grants, 8)).toBe(true);
    expect(
      matchesReceiptPermissions(
        grants.map((p) => ({ ...p, grantedActionsBitmap: 72 })),
        8,
      ),
    ).toBe(false);
    expect(matchesReceiptPermissions(grants.slice(1), 8)).toBe(false);
    expect(() =>
      accountPolicyDigest(randomUUID(), {
        operator,
        executor: operator,
        broadcaster: registry,
        recovery: config.resolver,
        receipt: config.parentRegistry,
      }),
    ).toThrow('separate');
  });
});
