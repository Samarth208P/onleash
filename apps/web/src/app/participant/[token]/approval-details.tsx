import type { ApprovalPlan } from '@/lib/participant/approval-schema';

export function approvalTime(ms: number) {
  return (
    new Date(ms).toLocaleString('en-GB', {
      dateStyle: 'medium',
      timeStyle: 'medium',
      timeZone: 'UTC',
    }) + ' UTC'
  );
}

export function ApprovalDetails({ plan }: { plan: ApprovalPlan }) {
  const details =
    plan.purpose === 'publication'
      ? [
          ['Public name', plan.preview.metadata.name],
          ['Name expires', approvalTime(Number(plan.preview.expiry) * 1000)],
          ['Public commitment', plan.preview.metadata.commitment],
          ['Identity registry', plan.preview.registry],
          ['Issuer', plan.preview.issuer],
          ['Record writer', plan.preview.record_writer],
          ['Name resolver', plan.preview.resolver],
          ['Parent registry', plan.preview.parent_registry],
        ]
      : [
          ['Proposed account', plan.preview.proposed_account],
          ['Permission ends', approvalTime(Date.parse(plan.preview.permission_expiry))],
          ['Allowed call', plan.preview.function],
          ['Receipt contract', plan.preview.receipt],
          ['Executor', plan.preview.executor],
          ['Broadcaster', plan.preview.broadcaster],
          ['Recovery authority', plan.preview.recovery],
          ['Account time lock', plan.preview.time_lock_seconds / 3600 + ' hours'],
        ];
  return (
    <div className="approval-review">
      <strong>
        {plan.purpose === 'publication'
          ? 'Public identity on Sepolia'
          : 'Receipt permissions on Sepolia'}
      </strong>
      <p>
        {plan.purpose === 'publication'
          ? 'The identity points to a random ENS name. The commitment lets a verifier compare it with your private report.'
          : 'The executor signs the receipt action and the broadcaster submits it. The account address must match the factory prediction before use.'}
      </p>
      <dl>
        {[['Operator', plan.preview.operator], ...details].map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <details>
        <summary>Exact approval data</summary>
        <p>
          Includes private request identifiers. Keep these details out of public messages and
          explorers.
        </p>
        <pre>{JSON.stringify({ preview: plan.preview, typed_data: plan.typed_data }, null, 2)}</pre>
      </details>
    </div>
  );
}
