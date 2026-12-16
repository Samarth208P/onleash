import { canPair } from '../src/features/agents/owner';
import { expect, test } from 'vitest';
import {
  rotationPayload,
  sample,
  decide,
  status,
  exportActivity,
  metricsPath,
} from '../src/features/agents/owner';

test('rotation binds old and replacement signatures and refuses pasted secrets or stale challenges', () => {
  const fields = new FormData();
  fields.set('public_key', '-----BEGIN PRIVATE KEY-----');
  expect(() => rotationPayload(fields, null, 100)).toThrow();
  fields.set('public_key', '-----BEGIN PUBLIC KEY-----\nabc\n-----END PUBLIC KEY-----');
  expect(rotationPayload(fields, null, 100)).toEqual({ public_key: fields.get('public_key') });
  fields.set('signature', 'b'.repeat(86));
  fields.set('previous_signature', 'a'.repeat(86));
  const proof = {
    challenge_id: 'proof',
    expires_at: new Date(200).toISOString(),
    message: 'sign me',
  };
  expect(rotationPayload(fields, proof, 100)).toEqual({
    challenge_id: 'proof',
    signature: 'b'.repeat(86),
    previous_signature: 'a'.repeat(86),
  });
  expect(() => rotationPayload(fields, proof, 200)).toThrow();
});
test('MCP setup only appears for active supported GitHub grants', () => {
  const grant = { active: true, resource: 'github:acme/docs', permissions: ['github:comment'] };
  expect(canPair(grant)).toBe(true);
  expect(canPair({ ...grant, active: false })).toBe(false);
  expect(canPair({ ...grant, permissions: ['tasks:read'] })).toBe(false);
  expect(canPair({ ...grant, resource: 'tasks:docs' })).toBe(false);
});
test('approval expires at five minutes even without a timer tick', () => {
  expect(status(sample(1000), 300999)).toBe('pending');
  expect(decide(sample(1000), 'approve', 301000).state).toBe('expired');
});
test('rejection and revocation prevent approval, revocation preserves completed work', () => {
  const pending = sample(0);
  expect(decide(decide(pending, 'reject', 1), 'approve', 2).state).toBe('rejected');
  expect(decide(decide(pending, 'revoke', 1), 'approve', 2).state).toBe('cancelled');
  const result = decide(decide(pending, 'approve', 1), 'revoke', 2);
  expect(result.state).toBe('verified');
  expect(result.revoked).toBe(true);
});
test('activity exports allowlist fields and neutralize spreadsheet formulas', () => {
  const row = {
    id: '1',
    action: '=SUM(1)',
    allowed: true,
    created_at: '2026-12-01',
    resource: 'private',
    reason: 'secret',
    connection_id: 'abc',
  };
  expect(JSON.parse(exportActivity([row], 'json'))).toEqual([
    { id: '1', action: '=SUM(1)', allowed: true, created_at: '2026-12-01' },
  ]);
  const csv = exportActivity([row], 'csv');
  expect(csv).toContain("'=SUM(1)");
  expect(csv).not.toMatch(/private|secret|abc/);
});
test('custom metric windows cover the entire last day UTC and reject inverted dates', () => {
  expect(metricsPath('id', '2026-11-30', '2026-12-01')).toBe(
    '/agents/id/metrics?from=2026-11-30T00:00:00.000Z&to=2026-12-02T00:00:00.000Z',
  );
  expect(() => metricsPath('id', '2026-12-02', '2026-12-01')).toThrow();
});
