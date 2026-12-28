import { z } from 'zod';
import { createWalletClient, getAddress, http, isAddressEqual, type Address, type Hex } from 'viem';
import { sepolia } from 'viem/chains';
import {
  authorizeResearchReceipt,
  buildMetaTxTypedData,
  configureReceiptPolicy,
  createIdentityClient,
  createJournaledExecutor,
  hasPublicationRoles,
  predictGovernedAccount,
  provisionGovernedAccount,
  registerIdentity,
  readAccountPolicy,
  submitGovernedReceipt,
  revokeResearchReceipt,
  verifyOnleashParent,
  verifyOnleashRequestResolver,
  type MetaTransaction,
  type TransactionExecutor,
} from '@leash/identity';
import {
  addressSchema,
  qualifiedDigest,
  agentRecordSchema,
  checkOutcomeSchema,
  type CheckOutcome,
} from '@leash/shared';
import { assertMigrationReady, jsonValue, type Database, type RequestRow } from './database.js';
import { postgresTransactionJournal } from './transaction-journal.js';
import { requireApproval } from './services/approvals.js';
import { readChainBinding, requireChainBinding } from './services/chain-privacy.js';
import { loadChainPlan } from './services/chain-plan.js';
import { createReceiptSigner, receiptSignerConfig } from './services/receipt-signer.js';

export function signerRpc(raw: string) {
  const u = new URL(raw);
  if (
    u.protocol !== 'http:' ||
    !['127.0.0.1', '[::1]'].includes(u.hostname) ||
    u.username ||
    u.password ||
    u.hash ||
    u.search
  )
    throw Error('Use a loopback wallet RPC on this computer');
  return u.toString();
}

const operation = z.enum([
  'predict',
  'account',
  'policy',
  'publish',
  'authorize',
  'receipt',
  'revoke',
]);
export async function runChainCommand(sql: Database, argv: string[], env = process.env) {
  const action = operation.parse(argv[0]);
  const requestId = z.string().uuid().parse(argv[1]);
  const receiptSigning = action === 'receipt' ? receiptSignerConfig(env) : undefined;
  const config = z
    .object({
      PUBLIC_API_URL: z.string().url(),
      LEASH_SEPOLIA_RPC_URL: z.string().url(),
      LEASH_RECEIPT_ADDRESS: z.string().optional(),
      LEASH_RECEIPT_ORGANIZER: z.string().optional(),
      LEASH_ENS_ISSUER_ADDRESS: z.string().optional(),
      LEASH_ENS_WRITER_ADDRESS: z.string().optional(),
    })
    .parse(env);
  const client = createIdentityClient(config.LEASH_SEPOLIA_RPC_URL);
  await assertMigrationReady(sql, AbortSignal.timeout(10000));
  const [row] = await sql<
    RequestRow[]
  >`SELECT * FROM agent_requests WHERE id=${requestId} AND (input IS NOT NULL OR ${action === 'revoke'})`;
  if (!row) throw Error('Request does not exist');
  if (action === 'predict') {
    const operator = getAddress(addressSchema.parse(argv[2]));
    const binding = await requireChainBinding(sql, requestId, row.organization_id);
    return {
      requestId,
      operator,
      account: await predictGovernedAccount(client, binding.accountId, operator),
      resolver_reference: binding.identityId,
    };
  }
  if (argv.at(-1) !== '--broadcast')
    throw Error('Review the participant preview and pass --broadcast to sign on Sepolia');
  // A combined run provisions the account first. Check the canonical ENS route before
  // any spend, even when the old registry still answers direct reads. Never block withdrawal.
  const checkParent = async () => {
    if (action === 'revoke' || !row.input.checks.includes('ens_binding')) return;
    const block = await client.getBlock({ blockTag: 'latest' });
    const parent = await verifyOnleashParent(client, block.number);
    if (parent.result !== 'verified')
      throw Error(`Sepolia ENS preflight failed (${parent.detail?.reason ?? 'unavailable'})`);
    const issuer = getAddress(addressSchema.parse(config.LEASH_ENS_ISSUER_ADDRESS));
    const writer = getAddress(addressSchema.parse(config.LEASH_ENS_WRITER_ADDRESS));
    if (
      !block.hash ||
      !(await hasPublicationRoles(client, block.number, issuer, writer)) ||
      (await client.getBlock({ blockNumber: block.number })).hash !== block.hash
    )
      throw Error('Verify Sepolia issuer and parent permissions before signing');
  };
  await checkParent();
  const transport = http(signerRpc(z.string().parse(env.LEASH_WALLET_RPC)), {
    // A local reviewed signer may wait for exact capability approval; public RPC timeouts stay short.
    timeout: 100000,
    retryCount: 0,
    fetchOptions: { redirect: 'error' },
  });
  const wallet = (account: Address) => createWalletClient({ chain: sepolia, account, transport });
  const maxGasPrice = BigInt(
    z
      .string()
      .regex(/^[1-9]\d*$/)
      .parse(env.LEASH_MAX_FEE_WEI),
  );
  if (action === 'revoke') {
    // Withdrawal must remain possible after the setup link or original approval expires.
    const organizer = getAddress(addressSchema.parse(env.LEASH_RECEIPT_ORGANIZER));
    const execute = createJournaledExecutor({
      client,
      wallet: wallet(organizer),
      journal: postgresTransactionJournal(sql),
      maxFeePerGas: maxGasPrice,
    });
    const binding = await readChainBinding(sql, requestId, row.organization_id);
    if (!binding && !row.input) throw Error('Archived request permissions have expired');
    return revokeResearchReceipt({
      client,
      requestId: binding?.accountId ?? requestId,
      receipt: getAddress(addressSchema.parse(config.LEASH_RECEIPT_ADDRESS)),
      organizer,
      execute,
    });
  }
  const plan = await loadChainPlan(
    sql,
    row,
    config,
    action === 'publish' ? 'publication' : 'account_policy',
  );
  const currentProof = async () => {
    const [found] = await sql<{ outcome: CheckOutcome }[]>`SELECT o.outcome FROM (
        SELECT id,state,redacted_at FROM check_runs
        WHERE request_id=${requestId} AND checks ? 'sample_task'
        ORDER BY created_at DESC,id DESC LIMIT 1
      ) r JOIN check_outcomes o ON r.id=o.run_id
      WHERE o.name='sample_task' AND r.state='completed' AND r.redacted_at IS NULL`;
    return found && checkOutcomeSchema.parse(found.outcome);
  };
  const currentDigest = async () => qualifiedDigest(await currentProof());
  const resultHash = action === 'receipt' ? await currentDigest() : undefined;
  const check = async () => {
    if (resultHash && resultHash !== (await currentDigest()))
      throw Error('Research result changed; review the new qualification');
    return requireApproval(sql, plan.scope);
  };
  await check();
  const journal = postgresTransactionJournal(sql);
  const forSender = (sender: Address) =>
    createJournaledExecutor({
      client,
      wallet: wallet(sender),
      journal,
      maxFeePerGas: maxGasPrice,
      beforeBroadcast: async () => {
        await checkParent();
        await check();
      },
    });
  const execute: TransactionExecutor = Object.assign(
    async (intent: Parameters<TransactionExecutor>[0]) => {
      await check();
      return forSender(intent.sender)(intent);
    },
    {
      async resume(id: string, digest: Hex) {
        const [entry] = await sql<
          { sender: Address }[]
        >`SELECT sender FROM chain_transactions WHERE operation_id=${id}`;
        return entry ? forSender(entry.sender).resume(id, digest) : undefined;
      },
    },
  );
  const proposed = plan.agent.governed_account;
  const predicted = proposed
    ? await predictGovernedAccount(client, plan.binding.accountId, plan.scope.operator)
    : undefined;
  if (proposed && (!predicted || !isAddressEqual(predicted, getAddress(proposed.address))))
    throw Error('Proposed account differs from the deterministic account for this request');
  if (plan.purpose === 'publication') {
    if (proposed && predicted) {
      const policy = await loadChainPlan(sql, row, config, 'account_policy');
      if (
        policy.purpose !== 'account_policy' ||
        (await readAccountPolicy(client, predicted, policy.policy, plan.binding.accountId))
          .result !== 'verified'
      )
        throw Error('Configure and verify the proposed account before publishing its address');
    }
    if (
      (
        await verifyOnleashRequestResolver(
          client,
          plan.binding.identityId,
          plan.identityConfig.recordWriter,
        )
      ).result !== 'verified'
    )
      throw Error('Deploy and verify the request-specific resolver before publication');
    const published = await registerIdentity({
      client,
      execute,
      requestId,
      agent: plan.agent,
      opening: plan.binding.opening,
      config: plan.identityConfig,
      approvedPublicationDigest: plan.scope.intentDigest,
    });
    if (
      published.ens_binding.result !== 'verified' ||
      published.ens_resolution.result !== 'verified'
    )
      throw Error('Published identity readback failed; reconcile the journal');
    // Update only the public identity fields. Preserve wallet proofs recorded by the worker.
    const patch = { ens: published.agent.ens, registry: published.agent.registry };
    await sql`INSERT INTO agents(request_id,record) VALUES (${requestId},${sql.json(jsonValue(agentRecordSchema.parse(published.agent)))})
      ON CONFLICT(request_id) DO UPDATE SET record=agents.record || ${sql.json(jsonValue(patch))}::jsonb`;
    return {
      name: published.agent.ens,
      approved_name: plan.publication.name,
      registry: published.agent.registry,
      evidence: published.ens_binding.evidence,
    };
  }
  if (!predicted) throw Error('A deterministic account is required');
  const input = {
    client,
    execute,
    requestId: plan.binding.accountId,
    policy: plan.policy,
    account: predicted,
    approvedPolicyDigest: plan.scope.intentDigest,
  };
  const sign = (sender: Address) => async (meta: MetaTransaction, version: string) => {
    await check();
    return wallet(sender).signTypedData(buildMetaTxTypedData(meta, predicted, sepolia.id, version));
  };
  switch (action) {
    case 'account':
      return provisionGovernedAccount(input);
    case 'policy':
      return configureReceiptPolicy({
        ...input,
        maxGasPrice,
        signConfiguration: sign(plan.policy.operator),
      });
    case 'authorize':
      return authorizeResearchReceipt({
        ...input,
        organizer: getAddress(addressSchema.parse(env.LEASH_RECEIPT_ORGANIZER)),
        expiresAt: BigInt(Math.floor(row.deadline.getTime() / 1000)),
      });
    case 'receipt':
      return submitGovernedReceipt({
        ...input,
        maxGasPrice,
        resultHash: plan.binding.resultCommitment(resultHash!),
        signReceipt: createReceiptSigner({
          config: receiptSigning!,
          requestId,
          endpoint: plan.agent.endpoint,
          opening: plan.binding.opening,
          account: predicted,
          resultHash: resultHash!,
          check,
          currentProof,
          signWallet: (meta, version) =>
            wallet(plan.policy.executor).signTypedData(
              buildMetaTxTypedData(meta, predicted, sepolia.id, version),
            ),
        }),
      });
    default:
      throw Error('Unexpected chain operation');
  }
}
