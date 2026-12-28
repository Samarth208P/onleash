import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { setInterval, clearInterval } from 'node:timers';
import { URL } from 'node:url';
import process from 'node:process';
import { keccak256, toHex } from 'viem';
import { chainPrivacy, readResearchReceipt } from '@leash/identity';
import { connectDatabase, createOrganization, migrate } from '../dist/database.js';
import { buildApp } from '../dist/app.js';
import { createAdapters } from '../dist/integrations.js';
import { runChainCommand } from '../dist/chain-command.js';

/** Called only from the disposable Anvil smoke. The public agent and qualification are test fixtures. */
export async function verifyGovernanceCommand({ client, operator, policy, organizer, rpcUrl }) {
  if (new URL(rpcUrl).hostname !== '127.0.0.1') throw Error('Use a disposable loopback fork');
  const db =
    process.env.TEST_DATABASE_URL ?? 'postgres://leash:leash_local_only@127.0.0.1:5432/leash';
  const local = new URL(db);
  if (
    local.hostname !== '127.0.0.1' ||
    local.search ||
    !['postgres:', 'postgresql:'].includes(local.protocol)
  )
    throw Error('Use disposable loopback PostgreSQL');
  const schema = 'gov_' + randomUUID().replaceAll('-', '');
  const sql = connectDatabase(db, schema),
    admin = connectDatabase(db);
  const origin = 'http://127.0.0.1:3002';
  const config = {
    PUBLIC_API_URL: origin,
    LEASH_SEPOLIA_RPC_URL: rpcUrl,
    LEASH_WALLET_RPC: rpcUrl,
    LEASH_RECEIPT_ADDRESS: policy.receipt,
    LEASH_RECEIPT_ORGANIZER: organizer,
    LEASH_RECEIPT_SIGNER: 'wallet',
    LEASH_MAX_FEE_WEI: '1000000000000',
  };
  const app = buildApp({
    sql,
    publicUrl: origin,
    setupSecret: randomBytes(32).toString('hex'),
    signingKey: generateKeyPairSync('ed25519')
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
      .toString(),
    adapters: createAdapters({}, { sql }),
    chainConfig: { LEASH_RECEIPT_ADDRESS: policy.receipt },
  });
  let timer,
    created = false;
  try {
    await admin`CREATE SCHEMA ${admin(schema)}`;
    created = true;
    await migrate(sql);
    const org = await createOrganization(sql, 'Governance CLI test');
    const response = await app.inject({
      method: 'POST',
      url: '/v1/agent-requests',
      headers: { authorization: 'Bearer ' + org.api_key, 'idempotency-key': randomUUID() },
      payload: {
        reference: 'fork-smoke',
        action: 'provision',
        checks: ['operator_consent', 'account_policy', 'sample_task'],
        resource_scope: { repo: 'Samarth208P/Leash', permissions: ['contents:read'] },
        deadline: new Date(Date.now() + 3600000).toISOString(),
      },
    });
    assert.equal(response.statusCode, 201);
    const { request_id: requestId, setup_url } = response.json();
    const path = new URL(setup_url).pathname;
    const view = await app.inject({ method: 'GET', url: path });
    const statement = view.json().consent_statement;
    const consent = await app.inject({
      method: 'POST',
      url: path + '/consent',
      payload: {
        statement,
        signature: await operator.signMessage({ message: statement }),
        operator: policy.operator,
      },
    });
    assert.equal(consent.statusCode, 200, JSON.stringify(consent.json()));
    assert.equal(consent.json().check?.result, 'verified', 'request-bound signed consent');
    const { account } = await runChainCommand(sql, ['predict', requestId, policy.operator], config);
    const { receipt, ...roles } = policy;
    const agent = {
      id: requestId,
      mode: 'provisioned',
      endpoint: 'https://research.example.org/',
      wallets: [],
      governed_account: { address: account, chain_id: 11155111, ...roles },
    };
    await sql`INSERT INTO agents(request_id,record) VALUES (${requestId},${sql.json(agent)})`;
    const preview = await app.inject({
      method: 'POST',
      url: path + '/approvals/account_policy/preview',
      payload: {},
    });
    assert.equal(preview.statusCode, 200);
    const signed = await operator.signTypedData(preview.json().typed_data);
    const accepted = await app.inject({
      method: 'POST',
      url: path + '/approvals/account_policy/accept',
      payload: { signature: signed },
    });
    assert.deepEqual(accepted.json(), { accepted: true });
    const runId = randomUUID(),
      resultHash = keccak256(toHex('qualified repo summary fixture'));
    await sql`INSERT INTO check_runs(id,request_id,checks,idempotency_key,input_hash,state) VALUES (${runId},${requestId},'["sample_task"]',${runId},${runId},'completed')`;
    const outcome = {
      result: 'passed',
      observed_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 300000).toISOString(),
      detail: { rubric: 'repo-summary-v1' },
      evidence: [{ kind: 'task_digest', ref: resultHash }],
    };
    await sql`INSERT INTO check_outcomes(run_id,name,outcome) VALUES (${runId},'sample_task',${sql.json(outcome)})`;
    timer = setInterval(() => void client.request({ method: 'evm_mine' }).catch(() => {}), 2000);
    const [step] =
      await sql`SELECT data FROM steps WHERE request_id=${requestId} AND name='chain-privacy-v1'`;
    const binding = chainPrivacy(requestId, step.data.opening);
    const run = (verb) => runChainCommand(sql, [verb, requestId, '--broadcast'], config);
    for (const verb of ['account', 'policy', 'authorize', 'receipt', 'receipt']) {
      const result = await run(verb);
      if (verb === 'policy' || verb === 'receipt') assert.equal(result.result, 'verified');
    }
    const [journal] = await sql`SELECT count(*) AS count FROM chain_transactions`;
    assert.equal(Number(journal.count), 5);
    const withdraw = await app.inject({ method: 'GET', url: path + '/revoke' });
    const revocation = withdraw.json().revocation_statement;
    const consentRevoke = await app.inject({
      method: 'POST',
      url: path + '/revoke',
      payload: {
        statement: revocation,
        signature: await operator.signMessage({ message: revocation }),
      },
    });
    assert.equal(consentRevoke.statusCode, 200);
    await assert.rejects(run('receipt'));
    await run('revoke');
    assert.equal(
      (
        await readResearchReceipt({
          client,
          requestId: binding.accountId,
          receipt,
          account,
          expectedResultHash: binding.resultCommitment(resultHash),
        })
      ).result,
      'failed',
    );
    process.stdout.write(
      'Passed SQL-backed CLI: signed participant consent and policy, real journal and loopback wallet RPC, restricted receipt replay, consent withdrawal and organizer revocation.\n',
    );
  } finally {
    clearInterval(timer);
    await app.close();
    await sql.end();
    if (created) await admin`DROP SCHEMA ${admin(schema)} CASCADE`;
    await admin.end();
  }
}
