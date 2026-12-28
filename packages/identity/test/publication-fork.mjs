/** Opt-in fork test. All state changes go to an ephemeral Anvil instance on loopback. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { URL } from 'node:url';
import { createPublicClient, createWalletClient, http, parseAbi, toHex } from 'viem';
import { sepolia } from 'viem/chains';
import {
  ONLEASH_SEPOLIA as parent,
  onleashIdentityConfig,
  chainPrivacy,
  newChainOpening,
  identityPublication,
  registerIdentity,
  resolveOnleashIdentity,
  createJournaledExecutor,
  isolatedResolverDeployment,
  verifyOnleashParent,
  verifyOnleashDiscovery,
  identityRegistryAbi,
  verifyOnleashRequestResolver,
  ensOperationalAbi,
} from '../dist/index.js';

export async function verifyPublicationFork({ rpcUrl, actors }) {
  assert.equal(new URL(rpcUrl).hostname, '127.0.0.1');
  const transport = http(rpcUrl, { retryCount: 0, timeout: 60000 });
  const client = createPublicClient({
    chain: sepolia,
    ccipRead: false,
    transport,
    pollingInterval: 100,
    cacheTime: 0,
  });
  assert.match(await client.request({ method: 'web3_clientVersion' }), /anvil/i);
  assert.equal(await client.getChainId(), 11155111);
  assert.equal(
    (await verifyOnleashParent(client)).result,
    'verified',
    'Fork has no verified ENS parent. Check the live deployment before publication.',
  );
  const snapshot = await client.request({ method: 'evm_snapshot' });
  const wallet = (account) => createWalletClient({ account, chain: sepolia, transport });
  try {
    const [operator, issuer, writer, broadcaster, recovery, executor, proposed] = actors.map(
      (a) => a.account.address,
    );
    const id = randomUUID(),
      opening = newChainOpening(),
      { identityId } = chainPrivacy(id, opening),
      expiry = (await client.getBlock()).timestamp + 7200n;
    const config = onleashIdentityConfig(
      parent.identityRegistry,
      expiry,
      {
        operator,
        issuer,
        recordWriter: writer,
      },
      identityId,
    );
    const agent = {
      id,
      mode: 'provisioned',
      endpoint: 'https://research.example.org/agents/' + id,
      wallets: [],
      governed_account: {
        chain_id: 11155111,
        operator,
        executor,
        broadcaster,
        recovery,
        address: proposed,
      },
    };
    const publication = identityPublication(id, agent, config, opening);
    const entries = new Map(),
      wallets = new Map();
    const journal = {
      withSenderLock: async (_sender, action) =>
        action({
          find: async (name) => entries.get(name),
          nextNonce: async (sender) =>
            Math.max(
              0,
              ...[...entries.values()].filter((e) => e.sender === sender).map((e) => e.nonce + 1),
            ),
          save: async (entry) => entries.set(entry.operation_id, entry),
        }),
    };
    for (const address of [operator, issuer, writer])
      wallets.set(
        address,
        createJournaledExecutor({
          client,
          wallet: wallet(address),
          journal,
          maxFeePerGas: 1000000000000n,
        }),
      );
    const execute = Object.assign(
      async (intent) => {
        const hash = await wallets.get(intent.sender)(intent);
        await client.request({ method: 'evm_mine' });
        return hash;
      },
      { resume: async (id, digest) => wallets.get(operator).resume(id, digest) },
    );
    const run = () =>
      registerIdentity({
        requestId: id,
        agent,
        config,
        opening,
        approvedPublicationDigest: publication.approvalDigest,
        client,
        execute,
      });
    await assert.rejects(run);
    assert.equal(entries.size, 0, 'unprivileged issuer/writer must not mint');
    // Test-only fixture setup for the deployed hierarchy. No parent signer is added to the runtime.
    await client.request({ method: 'anvil_impersonateAccount', params: [parent.owner] });
    await client.request({ method: 'anvil_setBalance', params: [parent.owner, toHex(10n ** 19n)] });
    const grants = parseAbi(['function grantRootRoles(uint256 roleBitmap,address account)']);
    try {
      for (const [addr, role, who] of [[parent.parentRegistry, 1n, issuer]]) {
        const hash = await wallet(parent.owner).writeContract({
          address: addr,
          abi: grants,
          functionName: 'grantRootRoles',
          args: [role, who],
        });
        assert.equal((await client.waitForTransactionReceipt({ hash })).status, 'success');
      }
      const otherId = randomUUID();
      for (const [requestId, recordWriter] of [
        [identityId, writer],
        [otherId, broadcaster],
      ]) {
        const deployment = isolatedResolverDeployment(requestId, recordWriter);
        const hash = await wallet(parent.owner).sendTransaction({
          to: deployment.to,
          data: deployment.data,
          value: 0n,
        });
        assert.equal((await client.waitForTransactionReceipt({ hash })).status, 'success');
        assert.equal(
          (await verifyOnleashRequestResolver(client, requestId, recordWriter)).result,
          'verified',
        );
      }
      const text = parseAbi(['function setText(bytes name,string key,string value)']);
      for (const address of [
        parent.resolver,
        isolatedResolverDeployment(otherId, broadcaster).resolver,
      ])
        await assert.rejects(
          client.simulateContract({
            address,
            abi: text,
            functionName: 'setText',
            args: ['0x', 'agent-context', 'must-not-write'],
            account: writer,
          }),
        );
      assert.equal(
        await client.readContract({
          address: parent.resolver,
          abi: ensOperationalAbi,
          functionName: 'roles',
          args: [0n, writer],
        }),
        0n,
      );
    } finally {
      await client.request({ method: 'anvil_stopImpersonatingAccount', params: [parent.owner] });
    }
    const result = await run();
    if (result.ens_binding.result !== 'verified') {
      const check = await resolveOnleashIdentity(client, publication.name);
      assert.fail(
        'Fork identity readback failed: ' +
          JSON.stringify({ binding: result.ens_binding.detail, discovery: check.outcome.detail }),
      );
    }
    assert.equal(result.ens_resolution.result, 'verified');
    const observed = await resolveOnleashIdentity(client, publication.name);
    assert.equal(observed.outcome.result, 'verified');
    assert.equal(observed.identity.owner, operator);
    assert.equal(
      (await verifyOnleashDiscovery(client, result.agent, { requestId: id, opening })).result,
      'verified',
    );
    assert.equal(observed.identity.governed_account, undefined);
    assert.equal(observed.identity.endpoint, undefined);
    assert.equal(observed.identity.commitment, publication.metadata.commitment);
    assert.equal(observed.identity.registry.agent_id, result.agent.registry.agent_id);
    assert.equal(entries.size, 4);
    const retry = await run();
    assert.deepEqual(retry.agent.registry, result.agent.registry);
    assert.equal(entries.size, 4);
    // A fresh receiver must stop trusting a formerly correct report after an ERC-8004 transfer.
    const beforeTransfer = await client.request({ method: 'evm_snapshot' });
    try {
      const receiver = createPublicClient({
        chain: sepolia,
        transport: http(rpcUrl),
        ccipRead: false,
        cacheTime: 0,
      });
      const tokenId = BigInt(result.agent.registry.agent_id);
      const recipient = actors[7].account.address;
      const transfer = await wallet(operator).writeContract({
        address: parent.identityRegistry,
        abi: parseAbi(['function transferFrom(address from,address to,uint256 tokenId)']),
        functionName: 'transferFrom',
        args: [operator, recipient, tokenId],
      });
      const mined = await client.waitForTransactionReceipt({ hash: transfer });
      assert.equal(mined.status, 'success');
      assert.equal(
        await receiver.readContract({
          address: parent.identityRegistry,
          abi: identityRegistryAbi,
          functionName: 'ownerOf',
          args: [tokenId],
          blockNumber: mined.blockNumber,
        }),
        recipient,
      );
      const stale = await verifyOnleashDiscovery(receiver, result.agent, {
        requestId: id,
        opening,
      });
      assert.equal(stale.result, 'failed');
      assert.equal(stale.detail.reason, 'identity_binding_mismatch');
      assert.equal((await resolveOnleashIdentity(receiver, publication.name)).identity, undefined);
      globalThis.console.log(
        'Passed: independent receiver observed local ERC-8004 transfer and denied the previous report.',
      );
    } finally {
      assert(await client.request({ method: 'evm_revert', params: [beforeTransfer] }));
    }
    await client.request({ method: 'evm_increaseTime', params: [7201] });
    await client.request({ method: 'evm_mine' });
    // Advance the test clock with the fork so the freshness guard still checks the child.
    const now = Date.now;
    const advanced = Number((await client.getBlock()).timestamp) * 1000;
    try {
      Date.now = () => advanced;
      const expired = await resolveOnleashIdentity(client, publication.name);
      assert.equal(expired.outcome.result, 'failed');
      assert.equal(expired.outcome.detail.reason, 'unissued_or_expired_child');
    } finally {
      Date.now = now;
    }
    globalThis.console.log(
      'Passed: isolated per-request resolvers, cross-resolver/shared-parent write rejection, real TS mint, distinct roles, four journaled transactions, discovery, retry and expiry on loopback fork.',
    );
  } finally {
    assert(await client.request({ method: 'evm_revert', params: [snapshot] }));
  }
}
