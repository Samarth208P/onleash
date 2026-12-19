import { it, expect } from 'vitest';
import { organizationInput } from '@leash/shared';
import { platformFixtures } from '../../../packages/shared/test/platform-fixtures.js';
import { installationSelection } from '../src/github-setup.js';
import { reviewDecision } from '../src/action-reviews.js';
import { actionDecision, proposal } from '../src/services/actions/index.js';

const inputs = {
  organization: organizationInput,
  activation: installationSelection,
  proposal,
  decision: actionDecision(null),
  resolution: reviewDecision,
};
it.each(platformFixtures)(
  'validates $contract using the route parser',
  ({ contract, valid, invalid }) => {
    const schema = inputs[contract];
    expect(schema.parse(valid)).toEqual(valid);
    for (const body of invalid) expect(schema.safeParse(body).success).toBe(false);
  },
);
