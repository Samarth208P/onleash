import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { createResultSigner } from '@onleash/identity';
import { checkNames } from '@onleash/shared';

export const signer = createResultSigner(
  generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
);
export const org = randomUUID(),
  request = randomUUID(),
  run = randomUUID(),
  address = '0x' + '12'.repeat(20),
  hash = '0x' + '34'.repeat(32);
export function report(
  age: Partial<Record<(typeof checkNames)[number], number>> = {},
  expiredWallet = false,
  extra: Record<string, unknown> = {},
  results: Partial<Record<(typeof checkNames)[number], string>> = {},
) {
  const time = new Date().toISOString(),
    expiry = new Date(Date.now() + 240000).toISOString();
  return signer.sign({
    version: '1',
    request_id: request,
    organization_id: org,
    reference: 'sample',
    state: 'completed',
    requested_checks: checkNames.filter(
      (n) => !['team_membership', 'proof_of_personhood'].includes(n),
    ),
    created_at: time,
    deadline: expiry,
    agent: {
      id: 'agent',
      mode: 'provisioned',
      wallets: [],
      ens: 'agent.onleash.eth',
      governed_account: {
        chain_id: 11155111,
        address,
        operator: address,
        executor: address,
        recovery: address,
        broadcaster: address,
      },
    },
    checks: Object.fromEntries(
      checkNames.map((name) => [
        name,
        {
          result:
            results[name] ??
            (name === 'runtime' ? 'reachable' : name === 'sample_task' ? 'passed' : 'verified'),
          observed_at: new Date(Date.now() - (age[name] ?? 0)).toISOString(),
          expires_at:
            name === 'agent_wallet_control' && expiredWallet
              ? new Date(Date.now() - 1).toISOString()
              : expiry,
          method: name === 'agent_wallet_control' ? 'signed_challenge' : 'test',
          detail:
            name === 'agent_wallet_control'
              ? { role: 'agent_wallet', chain_id: 11155111 }
              : { rubric: 'repo-summary-v1' },
          evidence:
            name === 'agent_wallet_control'
              ? [{ kind: 'challenge_id', ref: randomUUID() }]
              : [{ kind: 'task_digest', ref: hash }],
        },
      ]),
    ),
    latest_run_id: run,
    run_id: run,
    issued_at: time,
    expires_at: expiry,
    failed_steps: [],
    ...extra,
  });
}

/** A webhook delivery as onleash's outbox signs it: an outer envelope around the signed result. */
export function delivery(
  result = report(),
  fields: Partial<{ delivery_id: string; request_id: string; organization_id: string }> = {},
) {
  const delivery_id = fields.delivery_id ?? randomUUID();
  return {
    delivery_id,
    raw: JSON.stringify(
      signer.sign({
        version: '1',
        delivery_id,
        request_id: fields.request_id ?? request,
        organization_id: fields.organization_id ?? org,
        created_at: new Date().toISOString(),
        result,
      }),
    ),
  };
}
