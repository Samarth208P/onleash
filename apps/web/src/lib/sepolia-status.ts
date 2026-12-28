import type { IdentityDeploymentReport } from '@leash/identity';

export const checkIds = [
  'ens_parent',
  'ens_permissions',
  'identity_registry',
  'account_factory',
  'receipt',
] as const;
export type CheckId = (typeof checkIds)[number];
export type CheckState = 'passed' | 'blocked' | 'unavailable' | 'skipped';
export type Snapshot = {
  observedAt: string;
  expiresAt: string;
  block: string;
  checks: Record<CheckId, CheckState>;
};

// Never serialize the readiness report. Its configuration, funding and operational
// diagnostics are irrelevant to a public visitor.
export function publicSnapshot(report: IdentityDeploymentReport): Snapshot | null {
  const network = report.checks.filter((check) => check.scope === 'network');
  if (
    !network.some((c) => c.id === 'network.rpc' && c.status === 'passed') ||
    network.some(
      (c) => c.id === 'network.snapshot' || (c.id === 'network.rpc' && c.status !== 'passed'),
    )
  )
    return null;
  const find = (id: CheckId) => network.find((c) => c.id === 'network.' + id);
  const rpc = network.find((c) => c.id === 'network.rpc');
  const ref = rpc?.evidence?.find((e) => e.kind === 'block')?.ref;
  const hash = rpc?.evidence?.find((e) => e.kind === 'block_hash')?.ref;
  const block = /^eip155:11155111:(\d+)$/.exec(ref ?? '')?.[1];
  if (!block || !hash || !/^0x[0-9a-f]{64}$/i.test(hash)) return null;
  const checks = {} as Snapshot['checks'];
  for (const id of checkIds) {
    const check = find(id);
    checks[id] =
      check?.evidence?.some((e) => e.kind === 'block' && e.ref === ref) &&
      check.evidence.some((e) => e.kind === 'block_hash' && e.ref === hash)
        ? check.status
        : 'unavailable';
  }
  if (checks.ens_parent !== 'passed') checks.ens_permissions = 'skipped';
  return { observedAt: report.observed_at, expiresAt: report.expires_at, block, checks };
}
