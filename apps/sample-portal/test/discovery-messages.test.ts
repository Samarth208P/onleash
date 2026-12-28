import { expect, it } from 'vitest';
import { identityProblem, receiptMessage } from '../src/server/discovery-messages';
function failed(reason: string) {
  return { result: 'failed' as const, observed_at: '2026-12-28T06:00:00.000Z', detail: { reason } };
}
it('gives actionable discovery messages without printing provider details', () => {
  expect(identityProblem(failed('identity_binding_mismatch'))).toContain('ownership');
  expect(identityProblem(failed('unissued_or_expired_child'))).toContain('expired');
  expect(identityProblem({ ...failed('private-error'), result: 'unavailable' })).toContain(
    'Try again',
  );
  for (const message of [identityProblem, receiptMessage])
    expect(message(failed('private-error'))).not.toContain('private-error');
});
it('distinguishes inactive, missing, and conflicting receipt states', () => {
  expect(receiptMessage(failed('authorization_inactive'))).toContain('revocation');
  expect(receiptMessage(failed('receipt_missing'))).toContain('confirm submission');
  expect(receiptMessage(failed('hash_mismatch'))).toContain('differs');
});
