import { expect, it } from 'vitest';
import { journeyCoverage } from '../../../tests/journey-reporter';

it('requires all portable journeys in each browser and virtual passkeys in Chromium', () => {
  const chromium = journeyCoverage([]).unverified;
  expect(chromium).toContain('@passkey');
  for (const browser of ['firefox', 'webkit']) {
    expect(journeyCoverage([], browser).unverified).toEqual(
      chromium.filter((tag) => tag !== '@passkey'),
    );
  }
});

it('flags missing, skipped and expected-failure journeys independently of exports', () => {
  const report = journeyCoverage([
    { title: 'Export', tags: ['@export'], passed: true, skipped: false },
    { title: 'Passkey', tags: ['@passkey'], passed: false, skipped: true },
    { title: 'Archive', tags: ['@archive'], passed: false, skipped: false },
    { title: 'Optional', tags: [], passed: false, skipped: true },
  ]);
  expect(report.skipped).toEqual(['Passkey', 'Optional']);
  expect(report.unverified).toEqual([
    '@approval-race',
    '@agent-setup',
    '@touch-setup',
    '@touch-decision',
    '@keyboard-setup',
    '@keyboard-decision',
    '@workspace',
    '@team-transfer',
    '@archive',
    '@passkey',
    '@github-signup',
    '@provider-recovery',
    '@accessibility',
  ]);
});
