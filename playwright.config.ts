import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/e2e',
  forbidOnly: !!process.env.CI,
  reporter:
    process.env.ONLEASH_REQUIRE_JOURNEYS === '1'
      ? [['list'], ['./tests/journey-reporter.ts']]
      : 'list',
  use: { baseURL: 'http://127.0.0.1:3290', reducedMotion: 'reduce' },
  webServer: {
    command: 'node apps/web/node_modules/next/dist/bin/next start apps/web -H 127.0.0.1 -p 3290',
    url: 'http://127.0.0.1:3290/platform',
    env: { LEASH_API_URL: 'http://127.0.0.1:3292' },
    reuseExistingServer: false,
  },
});
