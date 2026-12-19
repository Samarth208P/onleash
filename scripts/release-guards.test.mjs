import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findCredential, checkExceptions } from './release-guards.mjs';

test('rejects inert credentials without returning the value', () => {
  const samples = [
    'ghp_' + 'x'.repeat(36),
    'github_pat_' + 'a'.repeat(82),
    '-----BEGIN ' + 'PRIVATE KEY-----\n' + 'A'.repeat(64),
    'ONLEASH_GITHUB_WEBHOOK_SECRET=' + 'B'.repeat(44),
    'LEASH_RUNTIME_SECRET="' + 'z'.repeat(43) + '"',
  ];
  for (const sample of samples) {
    const reason = findCredential(sample);
    assert.ok(reason);
    assert.ok(!reason.includes(sample));
  }
  for (const example of [
    '# placeholder',
    'LEASH_RUNTIME_SECRET=',
    'LEASH_RUNTIME_SECRET=\nONLEASH_GITHUB_WEBHOOK_SECRET=',
    'LEASH_RUNTIME_SECRET=${RUNTIME_SECRET}',
    '-----BEGIN PUBLIC KEY-----',
  ])
    assert.equal(findCredential(example), undefined);
});
test('exceptions have independent review and expire at the first deadline', () => {
  const now = Date.parse('2026-12-12T00:00:00Z');
  const record = {
    package: 'example',
    versions: '1.0.0',
    advisory: 'fixture',
    exposure: 'fixture only',
    mitigation: 'isolated',
    owner: 'alice',
    approver: 'bob',
    issue: 123,
    approved: '2026-12-01T00:00:00Z',
    expires: '2026-12-15T00:00:00Z',
    fixAvailable: false,
  };
  checkExceptions([], now);
  checkExceptions([record], now);
  for (const patch of [
    { approver: 'Alice' },
    { approver: ' ' },
    { approved: '2026-12-13T00:00:00Z' },
    { expires: 'invalid' },
    { expires: '2026-12-12T00:00:00Z' },
    { expires: '2026-12-15T00:00:01Z' },
    { fixAvailable: true },
    { issue: null },
    { owner: undefined },
    { approved: '2026-11-31T00:00:00Z' },
  ])
    assert.throws(() => checkExceptions([{ ...record, ...patch }], now));
  assert.throws(() => checkExceptions({}, now));
});
test('CI runs both high-severity audits and the repository guard', () => {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim());
  for (const cmd of [
    'pnpm audit --prod --audit-level high',
    'pnpm audit --audit-level high',
    'node scripts/check-release.mjs',
    'node --test scripts/release-guards.test.mjs',
  ])
    assert.ok(ci.includes('- run: ' + cmd), cmd);
});
