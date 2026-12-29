import type { FullConfig, FullResult, Reporter, Suite, TestCase } from '@playwright/test/reporter';

const required = [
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
  '@export',
  '@accessibility',
];
type Journey = { title: string; tags: string[]; passed: boolean; skipped: boolean };

export function journeyCoverage(tests: Journey[], browser = 'chromium') {
  return {
    skipped: tests.filter((t) => t.skipped).map((t) => t.title),
    unverified: required.filter((tag) => {
      if (tag === '@passkey' && (browser === 'firefox' || browser === 'webkit')) return false;
      const selected = tests.filter((t) => t.tags.includes(tag));
      return !selected.length || selected.some((t) => !t.passed);
    }),
  };
}

export default class JourneyReporter implements Reporter {
  private tests: TestCase[] = [];
  onBegin(_config: FullConfig, suite: Suite) {
    this.tests = suite.allTests();
    console.log(
      'Discovered browser journeys',
      this.tests.map((t) => t.title),
    );
  }
  async onEnd(result: FullResult) {
    const report = journeyCoverage(
      this.tests.map((test) => ({
        title: test.title,
        tags: test.tags,
        skipped: test.outcome() === 'skipped',
        passed: test.expectedStatus === 'passed' && test.results.at(-1)?.status === 'passed',
      })),
      process.env.ONLEASH_BROWSER,
    );
    console.log('Skipped browser journeys', report.skipped);
    if (report.unverified.length) {
      console.error('Required journeys without a passing result', report.unverified);
      if (result.status === 'passed') return { status: 'failed' as const };
    }
  }
}
