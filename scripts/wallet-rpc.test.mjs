import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { URL } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import {
  createWalletService,
  createWalletServer,
  operationalAccounts,
  transactionProposal,
  typedDataProposal,
  validateWalletManifest,
  approveWalletProposal,
  openWalletJournal,
} from './wallet-rpc.mjs';
import { buildMetaTxTypedData } from '../packages/identity/dist/index.js';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { privateKeyToAccount } = require('viem/accounts');
const {
  recoverTransactionAddress,
  recoverTypedDataAddress,
  parseTransaction,
  zeroAddress,
  zeroHash,
  createWalletClient,
  http,
} = require('viem');
const { sepolia } = require('viem/chains');
const keys = { operator: '0x' + '11'.repeat(32), executor: '0x' + '22'.repeat(32) };
const operator = privateKeyToAccount(keys.operator),
  executor = privateKeyToAccount(keys.executor);
const account = '0x3333333333333333333333333333333333333333';
const receipt = '0x4444444444444444444444444444444444444444';
const requestId = '11111111-2222-4333-8444-555555555555';
function manifest() {
  return {
    version: 1,
    request_id: requestId,
    chain_id: 11155111,
    governed_account: account,
    policy_digest: '0x' + 'ab'.repeat(32),
    publication_digest: '0x' + 'cd'.repeat(32),
    expires_at: new Date(Date.now() + 600000).toISOString(),
    rpc_url: 'http://127.0.0.1:8546',
    roles: { operator: operator.address, executor: executor.address },
    targets: [account, receipt],
    max_gas: '30000000',
    max_fee_per_gas_wei: '2000000000',
    total_transaction_budget_wei: '1000000000000000',
    approvals: [],
  };
}
const transaction = () => ({
  from: operator.address,
  chainId: '0xaa36a7',
  to: account,
  data: '0x12345678',
  value: '0x0',
  nonce: '0x0',
  gas: '0x5208',
  type: '0x2',
  maxFeePerGas: '0x3b9aca00',
  maxPriorityFeePerGas: '0x1',
});
function typedData() {
  const meta = {
    txRecord: {
      txId: 0n,
      releaseTime: 0n,
      status: 1,
      message: zeroHash,
      resultHash: zeroHash,
      params: {
        requester: executor.address,
        target: receipt,
        value: 0n,
        gasLimit: 5000000n,
        operationType: zeroHash,
        executionSelector: '0x12345678',
        executionParams: '0x',
      },
      payment: {
        recipient: zeroAddress,
        nativeTokenAmount: 0n,
        erc20TokenAddress: zeroAddress,
        erc20TokenAmount: 0n,
      },
    },
    params: {
      chainId: 11155111n,
      nonce: 0n,
      handlerContract: account,
      handlerSelector: '0xde0df793',
      action: 3,
      deadline: BigInt(Math.floor(Date.now() / 1000) + 240),
      maxGasPrice: 1000000000n,
      signer: executor.address,
    },
    message: zeroHash,
    signature: '0x',
    data: '0x12345678',
  };
  return JSON.parse(
    JSON.stringify(buildMetaTxTypedData(meta, account, 11155111, '1.1.0'), (_, v) =>
      typeof v === 'bigint' ? v.toString() : v,
    ),
  );
}
const approve = (m, p) =>
  m.approvals.push({
    kind: p.kind,
    signer: p.signer,
    digest: p.digest,
    approved_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 120000).toISOString(),
  });
function service(m, options = {}) {
  return createWalletService({
    manifest: m,
    readManifest: async () => m,
    capture: async () => {},
    rpc: async () => '0x0',
    journal: { entries: [], reserve: async () => {} },
    ...options,
  });
}
const operational = (m) => operationalAccounts(m, { keys });

test('capture mode has no keys, records public exact proposal and denies signing', async () => {
  const m = manifest(),
    captures = [];
  const call = service(m, { capture: async (p) => captures.push(p) });
  await assert.rejects(call('eth_signTransaction', [transaction()]));
  assert.equal(captures.length, 1);
  assert.equal(captures[0].request_id, requestId);
  assert.equal(captures[0].signature_created, false);
  assert.equal(captures[0].digest, transactionProposal(m, transaction()).digest);
  assert.ok(!JSON.stringify(captures).includes(keys.operator.slice(2)));
  assert.throws(() => service(m, { accounts: operational(m) }));
});

test('review helper recomputes the displayed proposal and refuses changed or stale captures', async () => {
  const m = manifest(),
    captured = [];
  const call = service(m, { capture: async (p) => captured.push(p) });
  await assert.rejects(call('eth_signTransaction', [transaction()]));
  await assert.rejects(
    call('eth_signTypedData_v4', [executor.address, JSON.stringify(typedData())]),
  );
  for (const proposal of captured) {
    const next = approveWalletProposal(m, proposal);
    assert.equal(next.approvals.length, 1);
    assert.equal(next.approvals[0].digest, proposal.digest);
    assert.throws(() => approveWalletProposal(m, { ...proposal, digest: zeroHash }));
    assert.throws(() => approveWalletProposal(m, { ...proposal, request_id: 'other' }));
    assert.throws(() =>
      approveWalletProposal(m, {
        ...proposal,
        observed_at: new Date(Date.now() - 91000).toISOString(),
      }),
    );
  }
  const altered = globalThis.structuredClone(captured[0]);
  altered.transaction.to = receipt;
  assert.throws(() => approveWalletProposal(m, altered));
});

test('wait mode requires an exact fresh capability before real signing; identical replay reuses bytes', async () => {
  const m = manifest(),
    accounts = operational(m);
  m.total_transaction_budget_wei = '21000000000000';
  const call = service(m, {
    mode: 'wait',
    accounts,
    pollMs: 1,
    capture: async (p) => {
      await setTimeout(5);
      approve(m, p);
    },
  });
  const signed = await call('eth_signTransaction', [transaction()]);
  assert.equal(
    await recoverTransactionAddress({ serializedTransaction: signed }),
    operator.address,
  );
  assert.equal(parseTransaction(signed).chainId, 11155111);
  assert.equal(await call('eth_signTransaction', [transaction()]), signed);
  await assert.rejects(call('eth_signTransaction', [{ ...transaction(), data: '0x11223344' }]));
  await assert.rejects(call('eth_signTransaction', [{ ...transaction(), nonce: '0x1' }]));
});

test('durable reservations enforce the total budget and nonce binding across restart; concurrent sessions fail', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'leash-wallet-test-'));
  let journal;
  try {
    const m = manifest();
    m.total_transaction_budget_wei = '21000000000000';
    journal = await openWalletJournal(m, directory);
    await assert.rejects(openWalletJournal(m, directory));
    await assert.rejects(
      openWalletJournal({ ...m, request_id: '11111111-2222-4333-8444-666666666666' }, directory),
    );
    const options = { mode: 'wait', accounts: operational(m), capture: async (p) => approve(m, p) };
    const first = service(m, { ...options, journal });
    const signature = await first('eth_signTransaction', [transaction()]);
    await first.stop();
    await journal.close();
    journal = await openWalletJournal(m, directory);
    assert.equal(journal.entries.length, 1);
    const restarted = service(m, { ...options, journal });
    assert.equal(await restarted('eth_signTransaction', [transaction()]), signature);
    await assert.rejects(restarted('eth_signTransaction', [{ ...transaction(), nonce: '0x1' }]));
    await assert.rejects(
      restarted('eth_signTransaction', [{ ...transaction(), data: '0x11223344' }]),
    );
    await restarted.stop();
    await journal.close();
    journal = await openWalletJournal(globalThis.structuredClone(m), directory);
    assert.equal(journal.entries.length, 1);
  } finally {
    await journal?.close();
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep));
    await rm(directory, { recursive: true, force: true });
  }
});

test('real typed-data signature recovers only the selected executor', async () => {
  const m = manifest(),
    typed = typedData();
  const p = typedDataProposal(m, executor.address, typed);
  approve(m, p);
  const signature = await service(m, { mode: 'wait', accounts: operational(m) })(
    'eth_signTypedData_v4',
    [executor.address, JSON.stringify(typed)],
  );
  assert.equal(await recoverTypedDataAddress({ ...typed, signature }), executor.address);
});

test('wrong key role, extra key and parent-address manifests cannot enable the bridge', () => {
  const m = manifest();
  assert.throws(() => operationalAccounts(m, { keys: { ...keys, operator: keys.executor } }));
  assert.throws(() => operationalAccounts(m, { keys: { ...keys, recovery: keys.operator } }));
  assert.throws(() =>
    validateWalletManifest({
      ...m,
      roles: { operator: '0x2f35EBB0142Bf8195D599a46257D1dC9C6d49434' },
    }),
  );
  assert.throws(() => validateWalletManifest({ ...m, chain_id: 1 }));
  assert.throws(() =>
    validateWalletManifest({ ...m, governed_account: operator.address.toLowerCase() }),
  );
  assert.throws(() =>
    validateWalletManifest({
      ...m,
      governed_account: '0xaC49EeFEa07120894BC8A5f42472183245f1305e',
    }),
  );
  assert.throws(() =>
    validateWalletManifest({ ...m, expires_at: new Date(Date.now() - 1).toISOString() }),
  );
});

test('transaction signer rejects delegation, changed chain/value/target, excessive fees and gas', () => {
  const m = manifest();
  for (const patch of [
    { chainId: '0x1' },
    { value: '0x1' },
    { to: operator.address },
    { authorizationList: [] },
    { accessList: [{ address: account, storageKeys: [] }] },
    { maxFeePerGas: '0x100000000' },
    { gas: '0x10000000' },
    { type: '0x4' },
    { from: receipt },
    { to: null },
    { gasPrice: '0x1' },
  ])
    assert.throws(() => transactionProposal(m, { ...transaction(), ...patch }));
});

test('typed-data signer rejects expired/long deadline, changed schema/chain/account/signer and nonzero payment', () => {
  const m = manifest();
  for (const change of [
    (t) => {
      t.message.params.deadline = '1';
    },
    (t) => {
      t.message.params.deadline = String(Math.floor(Date.now() / 1000) + 3600);
    },
    (t) => {
      t.domain.chainId = 1;
    },
    (t) => {
      t.domain.verifyingContract = receipt;
    },
    (t) => {
      t.message.params.signer = operator.address;
    },
    (t) => {
      t.message.txRecord.payment.nativeTokenAmount = '1';
    },
    (t) => {
      t.types.MetaTransaction.push({ name: 'delegation', type: 'bytes' });
    },
    (t) => {
      t.message.params.maxGasPrice = '3000000000';
    },
    (t) => {
      t.message.txRecord.params.gasLimit = '100000001';
    },
  ]) {
    const typed = typedData();
    change(typed);
    assert.throws(() => typedDataProposal(m, executor.address, typed));
  }
});

test('no approval, stale approval, substituted request manifest, cancellation and wrong nonce never sign', async () => {
  for (const scenario of ['missing', 'stale', 'request', 'cancelled', 'nonce']) {
    const m = manifest();
    let signCount = 0;
    const accounts = operational(m);
    accounts.set(operator.address, {
      address: operator.address,
      signTransaction: async () => {
        signCount++;
        return '0x';
      },
    });
    const p = transactionProposal(m, transaction());
    if (scenario !== 'missing') approve(m, p);
    if (scenario === 'stale') m.approvals[0].expires_at = new Date(Date.now() - 1).toISOString();
    const controller = new globalThis.AbortController();
    if (scenario === 'cancelled') controller.abort();
    const call = service(m, {
      mode: 'wait',
      accounts,
      waitMs: 1,
      pollMs: 1,
      readManifest: async () =>
        scenario === 'request' ? { ...m, request_id: '11111111-2222-4333-8444-666666666666' } : m,
      rpc: async () => (scenario === 'nonce' ? '0x1' : '0x0'),
    });
    await assert.rejects(call('eth_signTransaction', [transaction()], controller.signal));
    assert.equal(signCount, 0, scenario);
  }
});

test('revocation during the final nonce read prevents key use', async () => {
  const m = manifest(),
    accounts = operational(m);
  let signCount = 0;
  accounts.set(operator.address, {
    address: operator.address,
    signTransaction: async () => {
      signCount++;
      return '0x';
    },
  });
  approve(m, transactionProposal(m, transaction()));
  const call = service(m, {
    mode: 'wait',
    accounts,
    rpc: async () => {
      m.approvals = [];
      return '0x0';
    },
  });
  await assert.rejects(call('eth_signTransaction', [transaction()]));
  assert.equal(signCount, 0);
});

test('reservation persistence failure stops before key use', async () => {
  const m = manifest(),
    accounts = operational(m);
  let signCount = 0;
  accounts.set(operator.address, {
    address: operator.address,
    signTransaction: async () => {
      signCount++;
      return '0x';
    },
  });
  approve(m, transactionProposal(m, transaction()));
  const call = service(m, {
    mode: 'wait',
    accounts,
    journal: {
      entries: [],
      reserve: async () => {
        throw new Error('disk unavailable');
      },
    },
  });
  await assert.rejects(call('eth_signTransaction', [transaction()]));
  assert.equal(signCount, 0);
});

async function withServer(call, run) {
  const server = createWalletServer(call);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
}

test('HTTP denies hostile browser requests, spoofed Host, batches and oversized bodies', async () => {
  let called = 0;
  await withServer(
    async () => {
      called++;
      return '0xaa36a7';
    },
    async (origin) => {
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] });
      for (const patch of [
        { origin: 'https://evil.example' },
        { 'sec-fetch-site': 'cross-site' },
        { 'content-type': 'text/plain' },
      ]) {
        const response = await globalThis.fetch(origin, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...patch },
          body,
        });
        assert.equal(response.status, 403, JSON.stringify(patch));
        assert.equal(response.headers.get('access-control-allow-origin'), null);
      }
      const spoofedStatus = await new Promise((done, reject) => {
        const req = httpRequest(
          origin,
          {
            method: 'POST',
            headers: { host: 'attacker.example', 'content-type': 'application/json' },
          },
          (res) => {
            res.resume();
            done(res.statusCode);
          },
        );
        req.once('error', reject);
        req.end(body);
      });
      assert.equal(spoofedStatus, 403);
      for (const invalid of ['[' + body + ']', JSON.stringify({ padding: 'x'.repeat(140000) })]) {
        const response = await globalThis.fetch(origin, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: invalid,
        });
        assert.equal(response.status, 403);
      }
      assert.equal(called, 0);
    },
  );
});

test('real viem wallet prepares then signs through the exact-capability HTTP bridge', async () => {
  const m = manifest();
  const methods = [];
  const rpc = async (method) => {
    methods.push(method);
    if (method === 'eth_getTransactionCount') return '0x0';
    if (method === 'eth_getBlockByNumber')
      return {
        number: '0x1',
        timestamp: '0x1',
        gasLimit: '0x1c9c380',
        gasUsed: '0x0',
        baseFeePerGas: '0x100',
        transactions: [],
      };
    if (method === 'eth_maxPriorityFeePerGas') return '0x1';
    if (method === 'eth_gasPrice') return '0x200';
    if (method === 'eth_estimateGas') return '0x5208';
    throw new Error('Unexpected read RPC');
  };
  const call = service(m, {
    mode: 'wait',
    accounts: operational(m),
    rpc,
    capture: async (p) => approve(m, p),
  });
  await withServer(call, async (origin) => {
    const wallet = createWalletClient({
      chain: sepolia,
      account: operator.address,
      transport: http(origin, { retryCount: 0 }),
    });
    const prepared = await wallet.prepareTransactionRequest({
      to: account,
      data: '0x12345678',
      value: 0n,
      nonce: 0,
    });
    const signed = await wallet.signTransaction(prepared);
    assert.equal(
      await recoverTransactionAddress({ serializedTransaction: signed }),
      operator.address,
    );
    const typed = typedData();
    assert.equal(
      await recoverTypedDataAddress({
        ...typed,
        signature: await wallet.signTypedData({ ...typed, account: executor.address }),
      }),
      executor.address,
    );
  });
  assert.ok(methods.includes('eth_estimateGas'));
  assert.ok(!methods.includes('eth_sendRawTransaction'));
  for (const method of [
    'eth_sendRawTransaction',
    'eth_sendTransaction',
    'personal_sign',
    'eth_sign',
    'wallet_addEthereumChain',
  ])
    await assert.rejects(call(method, []));
});
