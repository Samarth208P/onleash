import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { URL } from 'node:url';
import process from 'node:process';
import { keccak256, toHex, getAddress } from 'viem';
import { startLocalAgent } from './local-agent.mjs';
import { runOnce } from '../dist/worker.js';
import { verifyResult, createResultSigner } from '@leash/identity';
import { simulateFork } from '../../../contracts/script/run-local-fork.mjs';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
  chainPrivacy,
  accountPolicyDigest,
  approvalTypedData,
  identityPublication,
  onleashIdentityConfig,
} from '@leash/identity';
import { createAdapters } from '../dist/integrations.js';
import { buildApp } from '../dist/app.js';
import { connectDatabase, createOrganization, migrate } from '../dist/database.js';
import { acceptApproval, issueApproval, requireApproval } from '../dist/services/approvals.js';

// Local demonstration only. Use the repository's loopback Docker PostgreSQL, never the hosted runtime.
const url = new URL(
  process.env.TEST_DATABASE_URL ?? 'postgres://leash:leash_local_only@127.0.0.1:5432/leash',
);
assert(
  ['postgres:', 'postgresql:'].includes(url.protocol) &&
    url.hostname === '127.0.0.1' &&
    !url.search,
  'Use a loopback PostgreSQL database for the local approval demo',
);
const schema = 'demo_' + randomUUID().replaceAll('-', '');
const admin = connectDatabase(url.href);
const sql = connectDatabase(url.href, schema);
const origin = 'http://127.0.0.1:3002';
const wallet = () => privateKeyToAccount(generatePrivateKey());
const useFork = process.argv.includes('--with-fork');
const operatorKey = generatePrivateKey(),
  executorKey = generatePrivateKey();
const operator = privateKeyToAccount(operatorKey),
  issuer = wallet(),
  writer = wallet(),
  executor = privateKeyToAccount(executorKey),
  broadcaster = wallet(),
  recovery = wallet();
// These addresses stand in for deployed contracts for this approval-only preview.
const receipt = wallet().address,
  proposedAccount = wallet().address;
const signingKey = generateKeyPairSync('ed25519')
  .privateKey.export({ format: 'pem', type: 'pkcs8' })
  .toString();
const requestedChecks = [
  'operator_consent',
  'agent_wallet_control',
  'ens_binding',
  'account_policy',
  ...(useFork ? ['ens_resolution', 'runtime', 'sample_task'] : []),
];
let runtime;
const app = buildApp({
  sql,
  publicUrl: origin,
  setupSecret: randomBytes(32).toString('hex'),
  signingKey,
  adapters: createAdapters({}, { sql }),
});
let created = false;
try {
  await admin`CREATE SCHEMA ${admin(schema)}`;
  created = true;
  await migrate(sql);
  const org = await createOrganization(sql, 'Local wallet demonstration');
  const response = await app.inject({
    method: 'POST',
    url: '/v1/agent-requests',
    headers: { authorization: 'Bearer ' + org.api_key, 'idempotency-key': randomUUID() },
    payload: {
      reference: 'local-wallet-demo',
      action: 'provision',
      checks: requestedChecks,
      resource_scope: { repo: 'Samarth208P/Leash', permissions: ['contents:read'] },
      deadline: new Date(Date.now() + 3600000).toISOString(),
    },
  });
  assert.equal(response.statusCode, 201);
  const { request_id: requestId, setup_url } = response.json();
  const path = new URL(setup_url).pathname;
  const view = await app.inject({ method: 'GET', url: path });
  assert.equal(view.statusCode, 200);
  const statement = view.json().consent_statement;
  const consent = await app.inject({
    method: 'POST',
    url: path + '/consent',
    payload: {
      statement,
      signature: await operator.signMessage({ message: statement }),
      operator: operator.address,
    },
  });
  assert.equal(consent.json().check?.result, 'verified');
  const source = await readFile(new URL('../../../README.md', import.meta.url), 'utf8');
  runtime = useFork ? await startLocalAgent(requestId) : undefined;
  const initial = runtime ? await runtime.observe(runtime.endpoint) : null;
  const resultHash = initial?.digest ?? keccak256(toHex(source.replace(/\r\n/g, '\n')));
  const [privacy] =
    await sql`SELECT data FROM steps WHERE request_id=${requestId} AND name='chain-privacy-v1'`;
  const binding = chainPrivacy(requestId, privacy.data.opening);
  const forkParams = {
    LEASH_LOCAL_OWNER_KEY: operatorKey,
    LEASH_LOCAL_EXECUTOR_KEY: executorKey,
    LEASH_LOCAL_REQUEST: keccak256(toHex(binding.accountId)),
    LEASH_LOCAL_RESULT: binding.resultCommitment(resultHash),
    LEASH_LOCAL_BROADCASTER: broadcaster.address,
    LEASH_LOCAL_RECOVERY: recovery.address,
    LEASH_LOCAL_LABEL: binding.label,
  };
  function field(log, label) {
    const rows = log
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith(label + ': '));
    assert.equal(rows.length, 1, 'Expected one fork evidence field: ' + label);
    return rows[0].slice(label.length + 2).split(' ')[0];
  }
  const plan = useFork ? await simulateFork({ ...forkParams, LEASH_LOCAL_PREVIEW: '1' }) : null;
  if (plan) assert.equal(getAddress(field(plan, 'Local owner')), operator.address);
  const policy = {
    operator: operator.address,
    executor: executor.address,
    broadcaster: broadcaster.address,
    recovery: recovery.address,
    receipt: plan ? getAddress(field(plan, 'Local receipt')) : receipt,
  };
  const config = onleashIdentityConfig(
    '0x8004A818BFB912233c491871b3d84c89A494BD9e',
    BigInt(Math.floor(Date.now() / 1000) + 86400),
    { operator: operator.address, issuer: issuer.address, recordWriter: writer.address },
  );
  if (plan)
    Object.assign(config, {
      parentName: 'leash-local-fixture.eth',
      parentRegistry: getAddress(field(plan, 'Local child registry')),
      resolver: getAddress(field(plan, 'Local resolver')),
      issuer: getAddress(field(plan, 'Local issuer')),
      recordWriter: getAddress(field(plan, 'Local writer')),
      nameExpiry: BigInt(field(plan, 'Local expiry')),
    });
  const agent = {
    id: requestId,
    mode: 'provisioned',
    endpoint: runtime?.endpoint ?? 'https://example.invalid/local-fixture',
    ...(runtime ? { signing_key: runtime.publicKey } : {}),
    wallets: [],
    governed_account: {
      chain_id: 11155111,
      address: plan ? getAddress(field(plan, 'Local governed account')) : proposedAccount,
      operator: operator.address,
      executor: executor.address,
      broadcaster: broadcaster.address,
      recovery: recovery.address,
    },
  };
  const publication = identityPublication(requestId, agent, config, privacy.data.opening);
  const base = {
    audience: origin,
    organizationId: org.organization_id,
    requestId,
    operator: operator.address,
  };
  process.stdout.write(
    useFork
      ? 'Local fork simulation with disposable wallets and a loopback agent. No public transactions will be sent.\n'
      : 'Approval-only preview with fixture addresses and endpoint. No chain transaction will be sent.\n',
  );
  for (const [purpose, intentDigest, preview] of [
    [
      'publication',
      publication.approvalDigest,
      {
        metadata: publication.metadata,
        issuer: config.issuer,
        recordWriter: config.recordWriter,
        registry: config.registry,
        expiry: String(config.nameExpiry),
      },
    ],
    [
      'account_policy',
      accountPolicyDigest(binding.accountId, policy),
      { ...policy, selector: 'submitReceipt(bytes32,bytes32)', recoveryDelaySeconds: 86400 },
    ],
  ]) {
    const scope = { ...base, purpose, intentDigest };
    const challenge = await issueApproval(sql, scope);
    process.stdout.write(JSON.stringify({ purpose, preview, intentDigest }, null, 2) + '\n');
    if (process.argv.includes('--interactive')) {
      const prompt = createInterface({ input: process.stdin, output: process.stdout });
      try {
        if (
          (
            await prompt.question(
              'Approve this ' + purpose + ' with the disposable local wallet? [yes/no] ',
            )
          )
            .trim()
            .toLowerCase() !== 'yes'
        )
          throw new Error('Declined by operator; no execution run');
      } finally {
        prompt.close();
      }
    }
    const signature = await operator.signTypedData(approvalTypedData(challenge));
    await acceptApproval(sql, scope, signature);
    assert.equal(await requireApproval(sql, scope), intentDigest);
    await assert.rejects(acceptApproval(sql, scope, signature), /unavailable/);
  }
  if (plan) {
    // Recheck both current scopes immediately before the disposable fork execution.
    await requireApproval(sql, {
      ...base,
      purpose: 'publication',
      intentDigest: publication.approvalDigest,
    });
    await requireApproval(sql, {
      ...base,
      purpose: 'account_policy',
      intentDigest: accountPolicyDigest(binding.accountId, policy),
    });
    const observed = await simulateFork({
      ...forkParams,
      LEASH_LOCAL_URI: publication.uri,
      ONLEASH_LOCAL_COMMITMENT: publication.metadata.commitment,
    });
    for (const label of [
      'Local owner',
      'Local governed account',
      'Local receipt',
      'Local child registry',
      'Local resolver',
      'Local issuer',
      'Local writer',
      'Local expiry',
    ])
      assert.equal(field(observed, label), field(plan, label));
    assert.equal(field(observed, 'Local name'), publication.name);
    assert.equal(field(observed, 'Local URI hash'), keccak256(toHex(publication.uri)));
    assert.equal(field(observed, 'Local receipt hash'), binding.resultCommitment(resultHash));
    const fresh = await runtime.observe(runtime.endpoint);
    assert.equal(binding.resultCommitment(fresh.digest), field(observed, 'Local receipt hash'));
    const walletChallenge = await app.inject({
      method: 'POST',
      url: path + '/wallet-challenge',
      payload: { address: executor.address, role: 'agent_wallet' },
    });
    assert.equal(walletChallenge.statusCode, 200);
    const proof = walletChallenge.json();
    const walletResult = await app.inject({
      method: 'POST',
      url: path + '/wallet-verify',
      payload: {
        challenge_id: proof.challenge_id,
        signature: await executor.signMessage({ message: proof.message }),
      },
    });
    assert.equal(walletResult.json().check.result, 'verified');
    const agentId = field(observed, 'Local ERC-8004 agent ID');
    const contextText = JSON.stringify({
      name: publication.name,
      registry: 'eip155:11155111:' + config.registry,
      agent_id: agentId,
      commitment: publication.metadata.commitment,
    });
    assert.equal(field(observed, 'Local context hash'), keccak256(toHex(contextText)));
    const refs = {
      ens_binding: publication.name,
      ens_resolution: publication.metadata.commitment,
      account_policy: field(observed, 'Local governed account'),
      runtime: runtime.endpoint,
      sample_task: fresh.digest,
    };
    const observedAt = new Date().toISOString();
    await runOnce(
      sql,
      {
        provisionAgent: async () => ({
          ...agent,
          ens: publication.name,
          registry: {
            chain_id: 11155111,
            standard: 'ERC-8004',
            address: config.registry,
            agent_id: agentId,
          },
        }),
        check: async ({ name }) => {
          assert.ok(Object.hasOwn(refs, name), 'No verified local observation');
          return {
            result:
              name === 'runtime' ? 'reachable' : name === 'sample_task' ? 'passed' : 'verified',
            method:
              name === 'runtime' || name === 'sample_task'
                ? 'local_tls_signed_agent'
                : 'local_foundry_readback',
            observed_at: observedAt,
            expires_at: new Date(Date.parse(observedAt) + 300000).toISOString(),
            evidence: [{ kind: 'local_demo', ref: refs[name] }],
          };
        },
      },
      createResultSigner(signingKey),
    );
    const detail = await app.inject({
      method: 'GET',
      url: '/v1/agent-requests/' + requestId,
      headers: { authorization: 'Bearer ' + org.api_key },
    });
    assert.equal(detail.statusCode, 200);
    const jwks = (await app.inject({ method: 'GET', url: '/.well-known/leash-keys' })).json();
    const report = verifyResult(detail.json().signed_result, jwks, {
      organizationId: org.organization_id,
      requestId,
      requiredChecks: requestedChecks,
    });
    assert.equal(report.state, 'completed');
    assert.equal(report.checks.sample_task.evidence[0].ref, fresh.digest);
    const folder = new URL('../../../.leash/demo/' + requestId + '/', import.meta.url);
    await mkdir(folder, { recursive: true });
    await writeFile(
      new URL('evidence.json', folder),
      JSON.stringify(
        {
          environment: 'local fork simulation',
          requestId,
          organizationId: org.organization_id,
          requiredChecks: requestedChecks,
          jwks,
          signed_result: detail.json().signed_result,
          task: fresh.report,
          receiptHash: binding.resultCommitment(resultHash),
        },
        null,
        2,
      ),
      { flag: 'wx' },
    );
    const rows = requestedChecks
      .map(
        (name) =>
          '| ' +
          name +
          ' | ' +
          report.checks[name].result +
          ' | ' +
          report.checks[name].method +
          ' |',
      )
      .join('\n');
    await writeFile(
      new URL('README.md', folder),
      '# Local identity and governed-account run\n\nThe receiving verifier accepted this request at ' +
        report.issued_at +
        '. This is a historical local observation. The process and fork state have been closed. No public transaction was sent.\n\n| Requested check | Outcome | Observation method |\n|---|---|---|\n' +
        rows +
        '\n\n- Request: ' +
        requestId +
        '\n- ENS: ' +
        publication.name +
        '\n- ERC-8004 token: ' +
        agentId +
        '\n- Governed account: ' +
        agent.governed_account.address +
        '\n- Allowed receipt hash: ' +
        binding.resultCommitment(resultHash) +
        '\n- Forbidden target: rejected by the Bloxchain target whitelist.\n- Source: fixed local checkout; no GitHub installation, hosted model or network delivery was verified.\n\n[Signed result and public verification material](evidence.json)\n',
      { flag: 'wx' },
    );
    process.stdout.write('Saved local evidence at ' + fileURLToPath(folder) + '\n');
    process.stdout.write(
      'Receiving verifier accepted all seven requested checks and the signed result.\n',
    );
    process.stdout.write(
      JSON.stringify(
        {
          environment: 'local fork only',
          requestId,
          agent: publication.name,
          agentId: field(observed, 'Local ERC-8004 agent ID'),
          governedAccount: agent.governed_account.address,
          receiptHash: binding.resultCommitment(resultHash),
          permitted: 'verified',
          forbiddenTarget: 'rejected',
        },
        null,
        2,
      ) + '\n',
    );
  }
  process.stdout.write(
    'PASS: request, signed consent, two separately signed and persisted approvals, replay rejection.\n',
  );
} finally {
  await runtime?.close();
  await app.close();
  await sql.end();
  if (created) await admin`DROP SCHEMA ${admin(schema)} CASCADE`;
  await admin.end();
}
