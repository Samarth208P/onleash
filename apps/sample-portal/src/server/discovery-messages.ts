import type { CheckOutcome } from '@leash/shared';

// Only communicate known outcomes. Never echo an RPC exception or unrecognized detail.
export function identityProblem(outcome: CheckOutcome) {
  if (outcome.result === 'unavailable')
    return 'Sepolia could not confirm this identity. Try again in a moment.';
  switch (outcome.detail?.reason) {
    case 'invalid_agent_name':
    case 'expected_direct_onleash_subname':
      return 'Enter a single agent name directly under onleash.eth.';
    case 'unissued_or_expired_child':
      return 'This name has not been issued or has expired. Ask the operator for a current name.';
    case 'identity_binding_mismatch':
      return 'The name, owner and identity records no longer agree. Pause access and ask the operator to verify ownership.';
    case 'invalid_discovery_records':
      return 'The public identity record is incomplete. Ask the operator to check publication.';
    default:
      return 'The ENS registration or resolver could not be verified. Ask the organizer to check the Sepolia deployment.';
  }
}

export function receiptMessage(outcome: CheckOutcome) {
  if (outcome.result === 'verified')
    return 'The research receipt matches the expected result at this block.';
  if (outcome.result === 'unavailable')
    return 'The receipt could not be read. Retry the lookup before relying on it.';
  switch (outcome.detail?.reason) {
    case 'authorization_inactive':
      return 'Receipt permission is inactive. Ask the organizer to check for expiry or revocation.';
    case 'receipt_missing':
      return 'No receipt was found. Ask the organizer to confirm submission.';
    case 'hash_mismatch':
      return 'The receipt differs from the expected result. Check the report before proceeding.';
    default:
      return 'The research receipt could not be verified. Check the report with the organizer.';
  }
}
