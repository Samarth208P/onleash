import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import {
  agentRecordSchema,
  isSuccessfulCheck,
  type AgentRecord,
  type CheckName,
  type CheckOutcome,
  type ResultPayload,
} from '@leash/shared';
import { createResultSigner, currentWalletProof } from '@leash/identity';
import { bounded, unavailable, type Adapters, type OperationContext } from './adapters.js';
import { jsonValue, requestView, type Database, type RequestRow, type RunRow } from './database.js';
import { LeaseLostError } from './errors.js';
import { readChainBinding } from './services/chain-privacy.js';
import { validateOutcome } from './outcomes.js';

export async function claimRun(sql: Database): Promise<RunRow | undefined> {
  const token = randomUUID();
  const [run] = await sql<
    RunRow[]
  >`UPDATE check_runs SET state = 'running', lease_token = ${token}, lease_until = now() + interval '60 seconds', attempts = attempts + 1
    WHERE id = (SELECT c.id FROM check_runs c JOIN agent_requests r ON r.id=c.request_id
      WHERE (c.state = 'queued' OR (c.state = 'running' AND c.lease_until < now()))
      AND r.input IS NOT NULL AND NOT workspace_suspended(r.organization_id)
      ORDER BY c.created_at FOR UPDATE OF c SKIP LOCKED LIMIT 1) RETURNING *`;
  return run;
}
export async function processRun(
  sql: Database,
  run: RunRow,
  adapters: Adapters,
  signer: ReturnType<typeof createResultSigner>,
) {
  const [row] = await sql<
    RequestRow[]
  >`SELECT * FROM agent_requests WHERE id = ${run.request_id} AND input IS NOT NULL`;
  if (!row) throw new Error('Missing request');
  const withLease = async (operation: (tx: TransactionSql) => Promise<void>) => {
    await sql.begin(async (tx) => {
      // Withdrawal takes the request lock before it retires a run. Use the same order so
      // a finishing worker cannot deadlock a withdrawal while publishing its result.
      await tx`SELECT id FROM agent_requests WHERE id=${row.id} FOR UPDATE`;
      const [locked] =
        await tx`SELECT id FROM check_runs WHERE id = ${run.id} AND lease_token = ${run.lease_token} AND state = 'running' AND lease_until > now() FOR UPDATE`;
      if (!locked) throw new LeaseLostError();
      await tx`UPDATE check_runs SET lease_until = now() + interval '60 seconds' WHERE id = ${run.id}`;
      await operation(tx);
    });
  };
  const context = (operationId: string, signal: AbortSignal): OperationContext => ({
    requestId: row.id,
    organizationId: row.organization_id,
    operationId,
    input: row.input,
    signal,
  });
  const participant = await sql<
    { name: CheckName; outcome: CheckOutcome }[]
  >`SELECT name, outcome FROM participant_checks WHERE request_id = ${row.id}`;
  const consent = participant.find((item) => item.name === 'operator_consent')?.outcome;
  const finished = await sql<
    { name: CheckName; outcome: CheckOutcome }[]
  >`SELECT name, outcome FROM check_outcomes WHERE run_id = ${run.id}`;
  let runConsent = finished.find((item) => item.name === 'operator_consent')?.outcome;
  const [organization] = await sql<
    { disabled: boolean }[]
  >`SELECT disabled FROM organizations WHERE id = ${row.organization_id}`;
  const allowed =
    consent?.result === 'verified' &&
    (!runConsent || runConsent.result === 'verified') &&
    (!consent.expires_at || Date.parse(consent.expires_at) > Date.now()) &&
    row.deadline > new Date() &&
    !organization?.disabled &&
    run.attempts <= 5;
  let agent: AgentRecord | null =
    (
      await sql<{ record: AgentRecord }[]>`SELECT record FROM agents WHERE request_id = ${row.id}`
    )[0]?.record ?? null;
  let provisionError: string | null = null;
  if (!agent && allowed) {
    try {
      await withLease(async () => {});
      const provisioned =
        row.input.action === 'connect_existing'
          ? row.input.existing_agent
          : adapters.provisionAgent
            ? await bounded((signal) =>
                adapters.provisionAgent!(context(`${row.id}:provision`, signal)),
              )
            : null;
      if (provisioned) {
        agent = agentRecordSchema.parse(provisioned);
        if (agent.mode !== (row.input.action === 'provision' ? 'provisioned' : 'connected'))
          throw new Error('Invalid provisioning mode');
        const wallets = await sql<
          { data: AgentRecord['wallets'][number] }[]
        >`SELECT data FROM steps WHERE request_id = ${row.id} AND name LIKE 'wallet:%'`;
        for (const { data } of wallets) {
          const existing = agent.wallets.find(
            (wallet) => wallet.role === data.role && wallet.chain_id === data.chain_id,
          );
          if (existing && existing.address.toLowerCase() !== data.address.toLowerCase())
            throw new Error('Wallet proof does not match provisioned wallet');
          if (!existing) agent.wallets.push(data);
        }
        await withLease(async (tx) => {
          await tx`INSERT INTO agents(request_id, record) VALUES (${row.id}, ${tx.json(jsonValue(agent))}) ON CONFLICT(request_id) DO NOTHING`;
          await tx`INSERT INTO steps(request_id, name, data) VALUES (${row.id}, 'provision', ${tx.json(jsonValue(agent))}) ON CONFLICT(request_id, name) DO NOTHING`;
        });
      } else provisionError = 'provision_adapter_not_configured';
    } catch (error) {
      if (error instanceof LeaseLostError) throw error;
      agent = null;
      provisionError = 'provision_failed';
    }
  }
  for (const name of [...run.checks].sort(
    (a, b) => Number(b === 'operator_consent') - Number(a === 'operator_consent'),
  )) {
    if (finished.some((item) => item.name === name)) continue;
    await withLease(async () => {});
    let outcome: CheckOutcome;
    const [currentConsent] = await sql<
      { outcome: CheckOutcome }[]
    >`SELECT outcome FROM participant_checks WHERE request_id = ${row.id} AND name = 'operator_consent'`;
    const [currentOrganization] = await sql<
      { disabled: boolean }[]
    >`SELECT disabled FROM organizations WHERE id = ${row.organization_id}`;
    const canCheck =
      allowed &&
      (!runConsent || runConsent.result === 'verified') &&
      !currentOrganization?.disabled &&
      row.deadline > new Date() &&
      currentConsent?.outcome.result === 'verified' &&
      (!currentConsent.outcome.expires_at ||
        Date.parse(currentConsent.outcome.expires_at) > Date.now());
    if (!canCheck)
      outcome = unavailable(
        run.attempts > 5
          ? 'retry_limit_exhausted'
          : row.deadline <= new Date()
            ? 'request_expired'
            : 'valid_consent_required',
      );
    else {
      try {
        // Initial participant observations are evidence; a refresh always calls a fresh verifier.
        const initial =
          run.input_hash &&
          (
            await sql<
              { idempotency_key: string }[]
            >`SELECT idempotency_key FROM check_runs WHERE id = ${run.id}`
          )[0]?.idempotency_key === 'initial';
        const stored = participant.find((item) => item.name === name)?.outcome;
        const prior =
          initial || (name === 'agent_wallet_control' && currentWalletProof(stored))
            ? stored
            : undefined;
        if (prior)
          outcome =
            prior.expires_at && Date.parse(prior.expires_at) <= Date.now()
              ? unavailable('participant_observation_expired')
              : prior;
        else if (!agent && !['team_membership', 'github_access', 'operator_consent'].includes(name))
          outcome = unavailable(provisionError ?? 'agent_unavailable');
        else
          outcome = adapters.check
            ? validateOutcome(
                name,
                await bounded((signal) =>
                  adapters.check!({ ...context(`${run.id}:${name}`, signal), name, agent }),
                ),
              )
            : unavailable('check_adapter_not_configured');
      } catch {
        outcome = unavailable('check_failed');
      }
    }
    if (
      isSuccessfulCheck(name, outcome) &&
      outcome.expires_at &&
      Date.parse(outcome.expires_at) <= Date.now()
    )
      outcome = unavailable('observation_expired');
    await withLease(async (tx) => {
      await tx`INSERT INTO check_outcomes(run_id, name, outcome) VALUES (${run.id}, ${name}, ${tx.json(jsonValue(outcome))}) ON CONFLICT(run_id, name) DO NOTHING`;
      // An outage is not a new consent decision. Keep the last real observation for retries.
      if (name === 'operator_consent' && ['verified', 'failed'].includes(outcome.result))
        await tx`UPDATE participant_checks SET outcome = ${tx.json(jsonValue(outcome))} WHERE request_id = ${row.id} AND name = 'operator_consent'`;
    });
    // Still fail closed for this run, including when its checkpoints are resumed after a crash.
    if (name === 'operator_consent') runConsent = outcome;
  }
  const view = await requestView(sql, row);
  const now = new Date();
  const failed =
    !agent ||
    row.input.checks.some(
      (name) =>
        !isSuccessfulCheck(name, view.checks[name]) ||
        (view.checks[name].expires_at &&
          Date.parse(view.checks[name].expires_at!) <= now.getTime()),
    );
  const state = failed ? 'action_required' : 'completed';
  const expiries = row.input.checks
    .map((name) => view.checks[name].expires_at)
    .filter((value): value is string => !!value)
    .map(Date.parse);
  const payload: ResultPayload = {
    ...view,
    state,
    failed_steps: [
      ...(!agent ? ['provision_agent'] : []),
      ...row.input.checks.filter(
        (name) =>
          !isSuccessfulCheck(name, view.checks[name]) ||
          (view.checks[name].expires_at &&
            Date.parse(view.checks[name].expires_at!) <= now.getTime()),
      ),
    ],
    version: '1',
    run_id: run.id,
    issued_at: now.toISOString(),
    expires_at: new Date(
      Math.min(row.deadline.getTime(), now.getTime() + 3600_000, ...expiries),
    ).toISOString(),
  };
  if (
    !failed &&
    (row.input.checks.includes('ens_binding') || row.input.checks.includes('account_policy'))
  ) {
    const binding = await readChainBinding(sql, row.id, row.organization_id);
    if (binding) payload.chain_opening = binding.opening;
  }
  const signed = signer.sign(payload);
  await withLease(async (tx) => {
    await tx`UPDATE check_runs SET state = 'completed', result = ${tx.json(jsonValue(signed))}, completed_at = now(), lease_until = NULL WHERE id = ${run.id}`;
    await tx`UPDATE agent_requests SET state = ${state} WHERE id = ${row.id} AND latest_run_id = ${run.id}`;
    if (
      row.input.webhook_url &&
      (
        await tx`SELECT 1 FROM organizations WHERE id=${row.organization_id} AND NOT disabled FOR SHARE`
      ).length
    ) {
      const deliveryId = randomUUID();
      const envelope = signer.sign({
        version: '1',
        delivery_id: deliveryId,
        request_id: row.id,
        organization_id: row.organization_id,
        created_at: now.toISOString(),
        result: signed,
      });
      await tx`INSERT INTO outbox(id, request_id, run_id, url, envelope) VALUES (${deliveryId}, ${row.id}, ${run.id}, ${row.input.webhook_url}, ${tx.json(jsonValue(envelope))}) ON CONFLICT(run_id) DO NOTHING`;
    }
  });
}
export async function runOnce(
  sql: Database,
  adapters: Adapters,
  signer: ReturnType<typeof createResultSigner>,
) {
  const run = await claimRun(sql);
  if (!run) return false;
  await processRun(sql, run, adapters, signer);
  return true;
}
