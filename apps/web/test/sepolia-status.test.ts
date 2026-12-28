import { it, expect } from 'vitest';
import type { IdentityDeploymentReport } from '@leash/identity';
import { checkIds, publicSnapshot } from '../src/lib/sepolia-status';
import { chainGuidance } from '../src/lib/chain-guidance';

const start = '2026-12-28T06:00:00.000Z';
const end = '2026-12-28T06:05:00.000Z';
function report(): IdentityDeploymentReport {
  return {
    scope: 'deployment_prerequisites',
    status: 'blocked',
    observed_at: start,
    expires_at: end,
    limitations: ['internal'],
    checks: ['rpc', ...checkIds, 'funds.issuer'].map((key) => ({
      id: 'network.' + key,
      status: 'passed',
      scope: 'network',
      reason: 'internal',
      action: 'private action',
      evidence: [
        { kind: 'block', ref: 'eip155:11155111:123' },
        { kind: 'block_hash', ref: '0x' + 'a'.repeat(64) },
      ],
    })),
  };
}
it('projects only the five public observations, block and lifetime', () => {
  expect(publicSnapshot(report())).toEqual({
    observedAt: start,
    expiresAt: end,
    block: '123',
    checks: {
      ens_parent: 'passed',
      ens_permissions: 'passed',
      identity_registry: 'passed',
      account_factory: 'passed',
      receipt: 'passed',
    },
  });
});
it('rejects wrong chains, replaced blocks and failed final reads', () => {
  const wrong = report();
  wrong.checks[0]!.evidence![0]!.ref = 'eip155:1:123';
  expect(publicSnapshot(wrong)).toBeNull();
  for (const id of ['network.snapshot', 'network.rpc']) {
    const r = report();
    r.checks.push({ ...r.checks[0]!, id, status: 'unavailable' });
    expect(publicSnapshot(r)).toBeNull();
  }
});
it('drops mismatched block hashes and skips dependent permissions', () => {
  const r = report();
  r.checks[1]!.evidence![1]!.ref = '0x' + 'b'.repeat(64);
  expect(publicSnapshot(r)?.checks).toMatchObject({
    ens_parent: 'unavailable',
    ens_permissions: 'skipped',
    receipt: 'passed',
  });
  r.checks[1]!.evidence = r.checks[0]!.evidence!;
  r.checks[1]!.status = 'blocked';
  expect(publicSnapshot(r)?.checks).toMatchObject({
    ens_parent: 'blocked',
    ens_permissions: 'skipped',
  });
});
it('stops describing expired request checks as verified and keeps pending distinct from failure', () => {
  const c = { result: 'verified' as const, observed_at: start, expires_at: end };
  const now = Date.parse(end);
  expect(chainGuidance('account_policy', c, now - 1)?.title).toBe('Verified');
  expect(chainGuidance('account_policy', c, now)?.title).toBe('Expired');
  expect(chainGuidance('ens_binding', { ...c, result: 'failed' }, now)?.hint).toContain('transfer');
  expect(chainGuidance('ens_binding', { ...c, result: 'pending' }, now)?.title).toBe('Pending');
  expect(chainGuidance('ens_resolution', { ...c, result: 'unavailable' }, now)?.title).toBe(
    'Unavailable',
  );
  expect(chainGuidance('runtime', c, now)).toBeUndefined();
});
