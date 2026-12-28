import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { privateKeyToAccount } from 'viem/accounts';
import { keccak256, parseTransaction, toHex } from 'viem';
import { isolatedResolverDeployment, ONLEASH_SEPOLIA } from '../dist/index.js';
import {
  applyValidatedBootstrap,
  bootstrapPlanHash,
  validateBootstrapPlan,
} from '../scripts/bootstrap-apply-core.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const json = async (path) => JSON.parse(await readFile(join(root, path), 'utf8'));
const reviewed = await json('packages/identity/bootstrap-proposal.json');
const manifest = await json('docs/deployments/onleash-operations-proposed.json');
const source = await readFile(join(root, 'contracts/src/ResearchReceipt.sol'), 'utf8');
// These tests use the reviewed bytes, not a fresh compile: a build made with a different
// toolchain does not reproduce them byte for byte, so the exact-bytecode check fails in CI.
// Operators still validate against their own compiled artifact.
// - Creation bytecode: the reviewed deploy calldata minus its one ABI-encoded address argument.
// - Runtime bytecode: the deployed contract, with the organizer immutable zeroed. The validator
//   checks it against receipt.expected_runtime_keccak256 in the reviewed plan.
const reviewedRuntime = await json('packages/identity/test/research-receipt-reviewed.json');
const artifact = {
  abi: [
    {
      type: 'constructor',
      inputs: [{ name: 'organizer_', type: 'address' }],
      stateMutability: 'nonpayable',
    },
  ],
  bytecode: { object: reviewed.transactions[0].data.slice(0, -64) },
  deployedBytecode: reviewedRuntime.deployedBytecode,
  metadata: {
    sources: {
      'src/ResearchReceipt.sol': {
        keccak256: keccak256(toHex(source.replace(/\r\n/g, '\n'))),
      },
    },
  },
};
const requestId = '11111111-2222-4333-8444-555555555555';
const fixture = () => {
  const plan = JSON.parse(JSON.stringify(reviewed));
  plan.request_id = requestId;
  const resolver = isolatedResolverDeployment(requestId, plan.roles.recordWriter);
  plan.resolver.address = resolver.resolver;
  plan.transactions[1].to = resolver.to;
  plan.transactions[2].to = ONLEASH_SEPOLIA.parentRegistry;
  plan.transactions[1].predicted_contract = resolver.resolver;
  plan.transactions[1].data = resolver.data;
  return plan;
};
const validate = (plan) =>
  validateBootstrapPlan({
    plan,
    requestId,
    expectedHash: bootstrapPlanHash(plan),
    manifest,
    artifact,
    source,
    reviewed,
  });

test('only the exact reviewed source, roles, destinations, calldata, nonce and spending limits validate', () => {
  assert.equal(validate(fixture()).maximum, 184363968000000000n);
  for (const change of [
    (p) => {
      p.transactions[1].to = reviewed.transactions[1].to;
    },
    (p) => {
      p.transactions[2].to = reviewed.transactions[2].to;
    },
    (p) => {
      p.request_id = reviewed.request_id;
    },
    (p) => {
      p.chain_id = 1;
    },
    (p) => {
      p.transactions[0].from = p.roles.issuer;
    },
    (p) => {
      p.transactions[0].to = p.roles.issuer;
    },
    (p) => {
      p.transactions[1].data += '00';
    },
    (p) => {
      p.transactions[2].to = p.roles.recordWriter;
    },
    (p) => {
      p.transactions[2].nonce++;
    },
    (p) => {
      p.transactions[3].value = '20000000000000001';
    },
    (p) => {
      p.transactions[3].proposed_gas_limit = '99999999';
    },
    (p) => {
      p.transactions[0].max_fee_per_gas_wei = '2000000001';
    },
    (p) => {
      p.transactions.push(p.transactions[7]);
    },
    (p) => {
      p.roles.recordWriter = p.roles.issuer;
    },
    (p) => {
      p.receipt.expected_runtime_keccak256 = '0x' + '00'.repeat(32);
    },
    (p) => {
      p.parent_pending_nonce++;
    },
    (p) => {
      p.blockers = ['not approved'];
    },
  ]) {
    const plan = fixture();
    change(plan);
    assert.throws(() => validate(plan));
  }
  assert.throws(() =>
    validateBootstrapPlan({
      plan: fixture(),
      requestId,
      expectedHash: '0x' + '00'.repeat(32),
      manifest,
      artifact,
      source,
      reviewed,
    }),
  );
  const tampered = (bytecode, text = source) =>
    validateBootstrapPlan({
      plan: fixture(),
      requestId,
      expectedHash: bootstrapPlanHash(fixture()),
      manifest,
      artifact: { ...artifact, bytecode: { object: bytecode } },
      source: text,
      reviewed,
    });
  const code = artifact.bytecode.object;
  assert.throws(() => tampered(code.slice(0, -2) + (code.endsWith('00') ? '01' : '00')));
  assert.throws(() => tampered(code, source + '\n// changed\n'));
});

// Public disposable test key. No network or real wallet file is used by these tests.
const testAccount = privateKeyToAccount('0x' + '11'.repeat(32));
async function withDirectory(action) {
  const directory = await mkdtemp(join(tmpdir(), 'leash-bootstrap-test-'));
  try {
    await action(directory);
  } finally {
    assert(resolve(directory).startsWith(resolve(tmpdir()) + sep));
    assert(directory.includes('leash-bootstrap-test-'));
    await rm(directory, { recursive: true, force: true });
  }
}
function executionFixture() {
  const tx = {
    step: 'local_test',
    from: testAccount.address,
    to: '0x2222222222222222222222222222222222222222',
    data: '0x',
    nonce: 0,
    value: '0',
    proposed_gas_limit: '21000',
    max_fee_per_gas_wei: '2000000000',
    maximum_fee_wei: '42000000000000',
  };
  const plan = {
    observed_at: new Date().toISOString(),
    parent_nonce_at_block: 0,
    block_number: '1',
    block_hash: '0x' + 'ab'.repeat(32),
    transactions: [tx],
  };
  const validated = { plan, hash: bootstrapPlanHash(plan), maximum: 42000000000000n };
  const state = {
    nonce: 0,
    sent: 0,
    signed: 0,
    receipts: new Map(),
    transactions: new Map(),
    failAfterSend: false,
    status: 'success',
  };
  const client = {
    getChainId: async () => 11155111,
    getBlock: async () => ({ hash: plan.block_hash, baseFeePerGas: 1n }),
    getTransactionCount: async () => state.nonce,
    getBalance: async () => 10n ** 18n,
    estimateGas: async () => 21000n,
    estimateMaxPriorityFeePerGas: async () => 1n,
    getTransactionReceipt: async ({ hash }) => {
      const receipt = state.receipts.get(hash);
      if (!receipt) throw Error('not found');
      return receipt;
    },
    getTransaction: async ({ hash }) => {
      const tx = state.transactions.get(hash);
      if (!tx) throw Error('not found');
      return tx;
    },
    sendRawTransaction: async ({ serializedTransaction }) => {
      state.sent++;
      state.nonce++;
      const hash = keccak256(serializedTransaction);
      const signed = parseTransaction(serializedTransaction);
      const blockHash = '0x' + 'cd'.repeat(32);
      state.transactions.set(hash, {
        ...signed,
        value: signed.value ?? 0n,
        hash,
        from: testAccount.address,
        input: signed.data ?? '0x',
        blockHash,
        blockNumber: 2n,
      });
      state.receipts.set(hash, {
        transactionHash: hash,
        status: state.status,
        blockNumber: 2n,
        blockHash,
        gasUsed: 21000n,
        effectiveGasPrice: 1n,
      });
      if (state.failAfterSend) throw Error('connection lost after acceptance');
      return hash;
    },
    waitForTransactionReceipt: async ({ hash }) => state.receipts.get(hash),
  };
  const account = {
    ...testAccount,
    signTransaction: async (tx) => {
      state.signed++;
      return testAccount.signTransaction(tx);
    },
  };
  return { validated, client, account, state, broadcast: true, afterStep: async () => {} };
}

test('wrong chain, signer, or pending nonce fails before signing', async () =>
  withDirectory(async (directory) => {
    for (const change of [
      (f) => {
        f.client.getChainId = async () => 1;
      },
      (f) => {
        f.account.address = '0x2222222222222222222222222222222222222222';
      },
      (f) => {
        f.state.nonce = 1;
      },
    ]) {
      const fixture = executionFixture();
      change(fixture);
      await assert.rejects(applyValidatedBootstrap({ ...fixture, journalDirectory: directory }));
      assert.equal(fixture.state.signed, 0);
      assert.equal(fixture.state.sent, 0);
    }
  }));

test('lost broadcast response reconciles identical journaled bytes without resigning or resending', async () =>
  withDirectory(async (directory) => {
    const fixture = executionFixture();
    fixture.state.failAfterSend = true;
    await assert.rejects(applyValidatedBootstrap({ ...fixture, journalDirectory: directory }));
    assert.equal(fixture.state.sent, 1);
    assert.equal(fixture.state.signed, 1);
    const saved = JSON.parse(await readFile(join(directory, '00.signed.json'), 'utf8'));
    assert.equal(saved.transaction_hash, keccak256(saved.serialized));
    const result = await applyValidatedBootstrap({ ...fixture, journalDirectory: directory });
    assert.equal(result.status, 'bootstrap_mined_and_verified');
    assert.equal(fixture.state.sent, 1);
    assert.equal(fixture.state.signed, 1);
    assert(!JSON.stringify(saved).includes('11'.repeat(32)));
  }));

test('mined revert stops before any later transaction', async () =>
  withDirectory(async (directory) => {
    const fixture = executionFixture();
    fixture.state.status = 'reverted';
    fixture.validated.plan.transactions.push({
      ...fixture.validated.plan.transactions[0],
      nonce: 1,
    });
    await assert.rejects(applyValidatedBootstrap({ ...fixture, journalDirectory: directory }));
    assert.equal(fixture.state.sent, 1);
    assert.equal(fixture.state.signed, 1);
  }));

test('tampered private journal cannot be replayed', async () =>
  withDirectory(async (directory) => {
    const fixture = executionFixture();
    await applyValidatedBootstrap({ ...fixture, journalDirectory: directory });
    const path = join(directory, '00.signed.json');
    const saved = JSON.parse(await readFile(path, 'utf8'));
    saved.serialized += '00';
    await writeFile(path, JSON.stringify(saved));
    await assert.rejects(applyValidatedBootstrap({ ...fixture, journalDirectory: directory }));
    assert.equal(fixture.state.sent, 1);
  }));

test('global parent lock excludes competing journal directories', async () =>
  withDirectory(async (directory) => {
    let release, entered;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const ready = new Promise((resolve) => {
      entered = resolve;
    });
    const first = executionFixture();
    const running = applyValidatedBootstrap({
      ...first,
      journalDirectory: join(directory, 'a'),
      lockDirectory: directory,
      beforeStart: async () => {
        entered();
        await gate;
      },
    });
    await ready;
    const second = executionFixture();
    await assert.rejects(
      applyValidatedBootstrap({
        ...second,
        journalDirectory: join(directory, 'b'),
        lockDirectory: directory,
      }),
    );
    assert.equal(second.state.signed, 0);
    release();
    await running;
  }));

test('fresh signature is withheld when the live authority check changes', async () =>
  withDirectory(async (directory) => {
    const fixture = executionFixture();
    await assert.rejects(
      applyValidatedBootstrap({
        ...fixture,
        journalDirectory: directory,
        beforeSign: async () => {
          throw Error('provenance changed');
        },
      }),
    );
    assert.equal(fixture.state.signed, 0);
    assert.equal(fixture.state.sent, 0);
  }));

test('a successful replacement receipt never completes the original reviewed transaction', async () =>
  withDirectory(async (directory) => {
    const fixture = executionFixture();
    fixture.client.waitForTransactionReceipt = async ({ hash }) => ({
      ...fixture.state.receipts.get(hash),
      transactionHash: '0x' + 'ee'.repeat(32),
    });
    let verified = false;
    await assert.rejects(
      applyValidatedBootstrap({
        ...fixture,
        journalDirectory: directory,
        afterStep: async () => {
          verified = true;
        },
      }),
    );
    assert.equal(verified, false);
    assert.equal(fixture.state.sent, 1);
  }));

test('mined transaction fields must match the exact signed funding destination', async () =>
  withDirectory(async (directory) => {
    const fixture = executionFixture();
    fixture.client.waitForTransactionReceipt = async ({ hash }) => {
      fixture.state.transactions.get(hash).to = testAccount.address;
      return fixture.state.receipts.get(hash);
    };
    let verified = false;
    await assert.rejects(
      applyValidatedBootstrap({
        ...fixture,
        journalDirectory: directory,
        afterStep: async () => {
          verified = true;
        },
      }),
    );
    assert.equal(verified, false);
    assert.equal(fixture.state.sent, 1);
  }));
