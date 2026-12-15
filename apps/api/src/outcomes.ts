import {
  checkOutcomeSchema,
  isSuccessfulCheck,
  type CheckName,
  type CheckOutcome,
} from '@onleash/shared';

export function validateOutcome(name: CheckName, value: unknown): CheckOutcome {
  const outcome = checkOutcomeSchema.parse(value);
  if (JSON.stringify(outcome).length > 8_192) throw new Error('Check outcome too large');
  if (Date.parse(outcome.observed_at) > Date.now() + 5000) throw new Error('Future observation');
  if (['pending', 'not_requested'].includes(outcome.result))
    throw new Error('Adapter did not perform requested check');
  if (
    ['verified', 'reachable', 'passed'].includes(outcome.result) &&
    !isSuccessfulCheck(name, outcome)
  )
    throw new Error('Invalid success result for check');
  if (isSuccessfulCheck(name, outcome) && (!outcome.method || !outcome.evidence?.length))
    throw new Error('Successful checks require method and evidence');
  if (outcome.expires_at && Date.parse(outcome.expires_at) <= Date.parse(outcome.observed_at))
    throw new Error('Invalid observation expiry');
  return outcome;
}
