import { defineConfig } from '@playwright/test';
const browserName = process.env.ONLEASH_BROWSER ?? 'chromium';
if (browserName !== 'chromium' && browserName !== 'firefox' && browserName !== 'webkit')
  throw Error('Unsupported browser');
const tls = browserName === 'webkit';
const baseURL = (tls ? 'https' : 'http') + '://127.0.0.1:3290';
export default defineConfig({
  testDir: './tests/e2e',
  // Virtual WebAuthn devices require the Chromium DevTools protocol.
  testIgnore: browserName === 'chromium' ? [] : ['**/passkeys.spec.ts'],
  forbidOnly: !!process.env.CI,
  reporter:
    process.env.ONLEASH_REQUIRE_JOURNEYS === '1'
      ? [['list'], ['./tests/journey-reporter.ts']]
      : 'list',
  use: { browserName, baseURL, ignoreHTTPSErrors: tls, reducedMotion: 'reduce' },
  webServer: {
    command: tls
      ? 'node apps/web/test/https-server.mjs'
      : 'node apps/web/node_modules/next/dist/bin/next start apps/web -H 127.0.0.1 -p 3290',
    url: baseURL + '/platform',
    ignoreHTTPSErrors: tls,
    env: { LEASH_API_URL: 'http://127.0.0.1:3292' },
    reuseExistingServer: false,
  },
});
