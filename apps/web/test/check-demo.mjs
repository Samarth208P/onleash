/* global URL,document,innerWidth,window */
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
export async function checkDemo(context, webOrigin) {
  const demo = await context.newPage();
  const unexpected = [];
  demo.on('request', (request) => {
    if (
      request.method() !== 'GET' ||
      new URL(request.url()).origin !== webOrigin ||
      request.url().includes('/v1/')
    )
      unexpected.push([request.method(), new URL(request.url()).origin]);
  });
  await demo.setViewportSize({ width: 390, height: 844 });
  await demo.goto(webOrigin + '/demo');
  const demoButton = (name) => demo.getByRole('button', { name, exact: true });
  await expect(demo.getByText(/Expires in /)).toBeVisible();
  await expect(demo.getByRole('combobox', { name: 'Workspace theme' })).toHaveValue('system');
  const dark = await demo.evaluate(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  await expect(demo.locator('main')).toHaveCSS(
    'background-color',
    dark ? 'rgb(16, 31, 48)' : 'rgb(220, 238, 255)',
  );
  await demoButton('Edit sample').click();
  await demo.getByLabel('New comment').fill('Use the current runtime.');
  await demoButton('Create new request').click();
  await demoButton('Approve once').press('Enter');
  await demoButton('Open sample receipt').click();
  await expect(demo.getByText('GitHub · acme/docs #42 · Sample comment 1')).toBeVisible();
  await expect(demo.getByText('Use the current runtime.', { exact: true })).toHaveCount(2);
  await demoButton('Revoke access').click();
  await expect(demo.getByText('Access revoked. Future requests are blocked.')).toBeVisible();
  await demoButton('Restart demo').click();
  await expect(demo.getByText('Use the current runtime.', { exact: true })).toHaveCount(0);
  await expect(demoButton('Open sample receipt')).toHaveCount(0);
  await demoButton('Reject').click();
  await expect(demo.getByText('You rejected this request.')).toBeVisible();
  await demoButton('Restart demo').click();
  await demoButton('Revoke access').click();
  await expect(demoButton('Approve once')).toHaveCount(0);
  assert.ok(
    await demo.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Mobile demo overflows',
  );
  assert.deepEqual(unexpected, []);
  await demo.close();
}
