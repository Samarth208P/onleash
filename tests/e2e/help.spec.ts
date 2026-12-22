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
