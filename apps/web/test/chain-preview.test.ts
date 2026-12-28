import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import {
  approvalTypedData,
  publicRegistration,
  RECEIPT_SELECTOR,
  RECEIPT_SIGNATURE,
} from '@leash/identity';
import { previewSchema, type Purpose } from '../src/lib/participant/approval-schema';
import { ApprovalDetails } from '../src/app/participant/[token]/approval-details';

const address = (n: number) => ('0x' + String(n).repeat(40)) as `0x${string}`;
const operator = address(1);
const digest = ('0x' + 'a'.repeat(64)) as `0x${string}`;
function challenge(purpose: Purpose) {
  const typed = approvalTypedData({
    purpose,
    operator,
    audience: 'https://example.com',
    requestId: '330aa57c-15ca-4f84-88a9-30311cc82473',
    organizationId: 'cef7fa10-944a-4910-a063-06e65ee66451',
    nonce: digest,
    intentDigest: digest,
    issuedAt: 1800000000,
    expiresAt: 1800000300,
  });
  return {
    purpose,
    accepted: false,
    typed_data: {
      ...typed,
      message: { ...typed.message, issuedAt: '1800000000', expiresAt: '1800000300' },
    },
  };
}
const name = 'proof-' + 'a'.repeat(32) + '.onleash.eth';
const identity = {
  ...challenge('publication'),
  preview: {
    chain_id: 11155111,
    operator,
    issuer: address(2),
    record_writer: address(3),
    registry: address(4),
    parent_registry: address(5),
    resolver: address(6),
    expiry: '1800010000',
    metadata: publicRegistration(name, digest),
  },
};
const policy = {
  ...challenge('account_policy'),
  preview: {
    chain_id: 11155111,
    operator,
    executor: address(2),
    broadcaster: address(3),
    recovery: address(4),
    receipt: address(5),
    proposed_account: address(6),
    function: RECEIPT_SIGNATURE,
    selector: RECEIPT_SELECTOR,
    signing_actions: [3],
    broadcasting_actions: [6],
    time_lock_seconds: 86400,
    permission_expiry: '2027-01-01T01:02:03.000Z',
    receipt_format: 'Randomized commitment',
    address_verification: 'Verify prediction',
  },
};
it('presents approved public fields and receipt limits before the expandable raw details', () => {
  for (const [input, expected] of [
    [identity, [name, 'Name expires', 'Record writer']],
    [policy, ['24 hours', 'Permission ends', RECEIPT_SIGNATURE, 'Recovery authority']],
  ] as const) {
    const plan = previewSchema.parse(input);
    const markup = renderToStaticMarkup(createElement(ApprovalDetails, { plan }));
    for (const item of expected) expect(markup.split('<details>')[0]).toContain(item);
    expect(markup).toContain('Exact approval data');
  }
});
it('rejects unexpected disclosure, changed calls, wrong operators, reused authorities and incorrect networks', () => {
  for (const preview of [
    { ...identity.preview, private_url: 'https://example.com' },
    { ...identity.preview, operator: address(9) },
    { ...identity.preview, chain_id: 1 },
    { ...identity.preview, metadata: { ...identity.preview.metadata, name: 'alice.onleash.eth' } },
  ])
    expect(previewSchema.safeParse({ ...identity, preview }).success).toBe(false);
  for (const change of [
    { selector: '0x12345678' },
    { recovery: operator },
    { signing_actions: [3, 4] },
    { time_lock_seconds: 0 },
  ]) {
    expect(
      previewSchema.safeParse({ ...policy, preview: { ...policy.preview, ...change } }).success,
    ).toBe(false);
  }
});
