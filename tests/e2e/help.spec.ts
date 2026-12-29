import { expect, test } from '@playwright/test';

test('signed-out owners can find recovery and separate public and private contacts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/platform');
  await page.getByRole('link', { name: 'Help and recovery' }).click();
  await expect(page).toHaveURL(/\/help$/);
  await expect(page.getByRole('heading', { name: 'Help and recovery' })).toBeVisible();
  await page.getByText('I lost a sign-in method', { exact: true }).click();
  await expect(page.getByText(/Support cannot reset/)).toBeVisible();
  const repo = 'https://github.com/Samarth208P/onleash';
  await expect(page.getByRole('link', { name: 'Ask a public question' })).toHaveAttribute(
    'href',
    repo + '/issues/new',
  );
  await expect(page.getByRole('link', { name: 'Report privately' })).toHaveAttribute(
    'href',
    repo + '/security/advisories/new',
  );
  await expect(page.getByRole('link', { name: 'API reference' })).toHaveAttribute(
    'href',
    repo + '/blob/main/docs/api-contract.md',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('dead ends explain themselves and offer a way on', async ({ page }) => {
  const missing = await page.goto('/no-such-page');
  expect(missing?.status()).toBe(404);
  await expect(page).toHaveTitle('Page not found · onleash');
  await expect(page.getByRole('link', { name: 'Go to the home page' })).toHaveAttribute(
    'href',
    '/',
  );
  await page.goto('/platform/connect');
  await expect(page.locator('main').getByRole('alert')).toContainText('This link is incomplete.');
  await expect(page.getByRole('link', { name: 'Back to workspace' })).toBeVisible();
});

test('Escape returns focus from a navigation link to the menu button', async ({ page }) => {
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 812 });
    await page.goto('/help');
    await page.waitForLoadState('networkidle');
    const toggle = page.getByRole('button', { name: 'Open menu' });
    await toggle.press('Enter');
    const menu = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(menu).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(menu.getByRole('link', { name: 'Agent platform' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(toggle).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Open platform', exact: true })).toBeFocused();
  }
});

test('signed-out visitors get the sign-in options without a session check', async ({ request }) => {
  for (const path of ['/platform', '/platform/organizations'])
    expect(await (await request.get(path)).text()).toContain('Continue with GitHub');
});

test('a link to a section opens at that section with smooth scrolling on', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 375, height: 600 });
  await page.goto('/platform/organizations#organization-access');
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#organization-access')).toBeInViewport();
});

test('a first visit to organizations shows no error', async ({ page }) => {
  await page.goto('/platform/organizations');
  const access = page.locator('.platform-panel', {
    has: page.getByRole('heading', { name: 'Organization key' }),
  });
  await expect(access.getByRole('button', { name: 'Open organization workspace' })).toBeEnabled();
  await expect(access.getByRole('alert')).toHaveCount(0);
});

test('the home menu does not open over the headline', async ({ page }) => {
  for (const width of [1024, 1280, 1360, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    const menu = page.getByRole('navigation', { name: 'Main navigation' });
    if (width < 1360) {
      await expect(menu).toBeHidden();
      continue;
    }
    await expect(menu).toBeVisible();
    const [nav, title, logo] = await Promise.all([
      menu.boundingBox(),
      page.locator('.h-title').boundingBox(),
      page.getByRole('link', { name: 'onleash home' }).boundingBox(),
    ]);
    expect(nav!.y + nav!.height, `${width}px`).toBeLessThanOrEqual(title!.y);
    expect(nav!.x, `${width}px`).toBeGreaterThan(logo!.x + logo!.width);
  }
});
