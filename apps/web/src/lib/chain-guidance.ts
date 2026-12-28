import type { CheckName, CheckOutcome } from '@leash/shared';

const failures = {
  ens_binding: 'Check the token owner and operator. A transfer can invalidate an earlier approval.',
  ens_resolution: 'Check the name’s registration, expiry and resolver before publishing again.',
  account_policy:
    'Check the executor, broadcaster, recovery authority and allowed receipt contract.',
};

export function chainGuidance(name: CheckName, check: CheckOutcome, now: number) {
  if (name !== 'ens_binding' && name !== 'ens_resolution' && name !== 'account_policy') return;
  if (check.result === 'pending')
    return {
      title: 'Pending',
      hint: 'Check the participant approval and transaction status before refreshing. Avoid duplicate submissions.',
    };
  if (check.result === 'unavailable')
    return {
      title: 'Unavailable',
      hint: 'The verifier could not complete the check. Review Sepolia status and retry the read.',
    };
  if (check.result === 'failed') return { title: 'Failed', hint: failures[name] };
  if (check.result !== 'verified') return;
  if (!check.expires_at || !(Date.parse(check.observed_at) <= now))
    return {
      title: 'Freshness unknown',
      hint: 'Refresh the evidence before relying on this result.',
    };
  if (!(Date.parse(check.expires_at) > now))
    return {
      title: 'Expired',
      hint: 'The earlier verification expired. Refresh all required checks before admission.',
    };
  return {
    title: 'Verified',
    hint: 'Verified at the recorded observation. The receiving portal rechecks current ownership, policy and receipt before granting access.',
  };
}
