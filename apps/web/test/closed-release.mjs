import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { env, argv } from 'node:process';
import { URL } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { checkDemo } from './check-demo.mjs';

// Anonymous smoke tests only. Never submit a real login, invitation or provider action.
const web = 'https://onleash-candidate-web.vercel.app';
const api = 'https://onleash-candidate-api.vercel.app';

// Opt in because starting OAuth creates a short-lived flow and consumes rate quota.
async function checkGithubStart(page, button) {
  const authorize = 'https://github.com/login/oauth/authorize**';
  const callback = web + '/auth/github/callback';
  let step = 'redirect';
  try {
    await page.route(authorize, (route) => route.fulfill({ status: 200, body: 'Captured' }));
    await button.click({ timeout: 12000 });
    await page.waitForURL(authorize, { timeout: 15000 });
    step = 'authorization parameters';
    const params = new URL(page.url()).searchParams;
    assert.ok(params.get('client_id'));
    if (env.GITHUB_LOGIN_CLIENT_ID)
      assert.equal(params.get('client_id'), env.GITHUB_LOGIN_CLIENT_ID);
    assert.equal(params.get('redirect_uri'), callback);
    assert.equal(params.get('scope'), '');
    assert.equal(params.get('code_challenge_method'), 'S256');
    assert.match(params.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
    const state = params.get('state');
    assert.ok(state);
    for (const [label, value, outcome] of [
      ['mismatched state', randomUUID(), 'failed'],
      ['cancellation', state, 'cancelled'],
      ['replay', state, 'failed'],
    ]) {
      step = label;
      const response = await page.request.get(callback, {
        params: { error: 'access_denied', state: value },
        maxRedirects: 0,
        timeout: 15000,
      });
      assert.ok([302, 303, 307].includes(response.status()));
      const redirect = new URL(response.headers().location, web);
      assert.equal(redirect.origin, web);
      assert.equal(redirect.searchParams.get('signin'), outcome);
    }
  } catch {
    // Playwright errors can include the complete OAuth query string.
    throw new Error(`GitHub smoke check failed at ${step}`);
  }
}

async function read(origin, path, status = 200) {
  const response = await globalThis.fetch(origin + path, {
    redirect: 'manual',
    signal: globalThis.AbortSignal.timeout(20000),
  });
  assert.equal(response.status, status, path);
  if (origin === api || path.startsWith('/platform'))
    assert.match(response.headers.get('cache-control') ?? '', /\bno-store\b/i, path);
  return response;
}

assert.equal((await (await read(api, '/health')).json()).status, 'ok');
assert.equal((await (await read(api, '/ready')).json()).status, 'ready');
const capabilities = await (await read(api, '/v1/platform/capabilities')).json();
const managed = argv.includes('--managed');
const publicTrial = managed || argv.includes('--public-trial');
assert.equal(capabilities.organization_signup, publicTrial);
if (publicTrial) {
  assert.equal(capabilities.research_jobs, managed);
  assert.equal(capabilities.qualification.runtime, managed);
  assert.equal(capabilities.qualification.github, false);
}
assert.equal(capabilities.managed_agents, managed);
assert.equal(typeof capabilities.github_login, 'boolean');
const checkGithub = argv.includes('--github-start');
if (checkGithub || publicTrial) assert.equal(capabilities.github_login, true);
await read(api, '/v1/platform/agents', 401);
const workspace = await read(web, '/platform');
assert.equal(workspace.headers.get('referrer-policy'), 'no-referrer');
assert.match(workspace.headers.get('x-robots-tag') ?? '', /noindex/);
const html = await workspace.text();
if (publicTrial) {
  assert.match(html, /Use test data only/);
  if (managed) assert.match(html, /Review each GitHub action/);
  assert.doesNotMatch(html, /New registrations are closed/);
} else assert.match(html, /New registrations are closed/);

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  await checkDemo(context, web);
  const page = await context.newPage();
  await page.goto(web + '/platform');
  const demoLink = publicTrial ? /Try Scout with sample data/ : /Try Scout without signing in/;
  await expect(page.getByRole('link', { name: demoLink })).toBeVisible();
  const github = page.getByRole('button', { name: 'Continue with GitHub' });
  if (capabilities.github_login) {
    await expect(github).toBeEnabled();
    if (checkGithub) await checkGithubStart(page, github);
  } else {
    await expect(page.getByText('GitHub sign-in is currently unavailable.')).toBeVisible();
    await expect(github).toHaveCount(0);
  }
  await context.close();
} finally {
  await browser.close();
}
