import { describe, expect, it, vi } from 'vitest';
import { decodeFunctionData, type PublicClient } from 'viem';
import { ONLEASH_SEPOLIA } from '../src/deployment.js';
import {
  ENS_TEXT_ROLE,
  ENS_TEXT_ADMIN_ROLE,
  ensOperationalAbi,
  isolatedResolverDeployment,
  onleashRequestResolver,
  verifyOnleashRequestResolver,
} from '../src/resolver.js';
import { identityPublication } from '../src/chain.js';
import { onleashIdentityConfig } from '../src/onleash.js';

const requestId = '11111111-2222-4333-8444-555555555555';
const writer = '0x1111111111111111111111111111111111111111';
describe('request-specific ENS resolvers', () => {
  it('derives stable, separate instances and encodes only writer/text-admin roles', () => {
    const tx = isolatedResolverDeployment(requestId, writer);
    expect(tx.resolver).toBe(onleashRequestResolver(requestId).address);
    expect(tx.resolver).not.toBe(
      onleashRequestResolver('11111111-2222-4333-8444-666666666666').address,
    );
    expect(tx.to).toBe(ONLEASH_SEPOLIA.factory);
    const call = decodeFunctionData({ abi: ensOperationalAbi, data: tx.data });
    expect(call.functionName).toBe('deployProxy');
    if (call.functionName !== 'deployProxy') throw Error('Incorrect factory call');
    const init = decodeFunctionData({ abi: ensOperationalAbi, data: call.args[2] });
    expect(init.functionName).toBe('initialize');
    expect(init.args).toEqual([
      [
        { account: writer, roleBitmap: ENS_TEXT_ROLE },
        { account: ONLEASH_SEPOLIA.owner, roleBitmap: ENS_TEXT_ADMIN_ROLE },
      ],
      [],
    ]);
    expect(() => isolatedResolverDeployment(requestId, ONLEASH_SEPOLIA.owner)).toThrow();
    expect(() => onleashRequestResolver('../bad')).toThrow();
  });
  it('binds the isolated resolver into the existing publication approval digest', () => {
    const config = onleashIdentityConfig(ONLEASH_SEPOLIA.identityRegistry, 1900000000n, {
      operator: '0x3333333333333333333333333333333333333333',
      issuer: '0x2222222222222222222222222222222222222222',
      recordWriter: writer,
    });
    const isolated = onleashIdentityConfig(config.registry, config.nameExpiry, config, requestId);
    const agent = {
      id: requestId,
      mode: 'provisioned' as const,
      endpoint: 'https://runtime.example/agents/' + requestId,
      wallets: [],
    };
    expect(identityPublication(requestId, agent, config, 'ab'.repeat(32)).approvalDigest).not.toBe(
      identityPublication(requestId, agent, isolated, 'ab'.repeat(32)).approvalDigest,
    );
  });
  it('requires pinned provenance, exact role separation and no extra root assignees', async () => {
    let count = ENS_TEXT_ROLE | ENS_TEXT_ADMIN_ROLE;
    let reorganized = false;
    const client = {
      ccipRead: false,
      getChainId: async () => 11155111,
      getBlock: vi.fn(async (query?: unknown) => ({
        number: 42n,
        hash: query && reorganized ? '0xchanged' : '0xoriginal',
      })),
      readContract: vi.fn(
        async ({ functionName, args }: { functionName: string; args?: unknown[] }) => {
          if (functionName === 'proxyLogic') return ONLEASH_SEPOLIA.proxyLogic;
          if (functionName === 'verifyContract') return ONLEASH_SEPOLIA.resolverImplementation;
          if (functionName === 'roleCount') return count;
          return args?.[1] === writer ? ENS_TEXT_ROLE : ENS_TEXT_ADMIN_ROLE;
        },
      ),
    } as unknown as PublicClient;
    expect((await verifyOnleashRequestResolver(client, requestId, writer)).result).toBe('verified');
    count += ENS_TEXT_ROLE;
    expect((await verifyOnleashRequestResolver(client, requestId, writer)).result).toBe('failed');
    count = ENS_TEXT_ROLE | ENS_TEXT_ADMIN_ROLE;
    reorganized = true;
    expect((await verifyOnleashRequestResolver(client, requestId, writer)).result).toBe(
      'unavailable',
    );
    reorganized = false;
    vi.mocked(client.readContract).mockRejectedValue(Error('private RPC credentials'));
    const report = await verifyOnleashRequestResolver(client, requestId, writer);
    expect(report.result).toBe('unavailable');
    expect(JSON.stringify(report)).not.toContain('private RPC');
  });
});
