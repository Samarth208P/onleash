import { temporaryOwner, signInTestOwner } from '../../apps/web/test/owner-wallet.mjs';
import { test, expect } from '@playwright/test';
import { randomBytes, randomUUID, generateKeyPairSync } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { buildApp } from '../../apps/api/dist/app.js';
import { connectDatabase, createOrganization, migrate } from '../../apps/api/dist/database.js';

test('platform motion respects pointer and reduced-motion changes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/platform');
  const piece = page.locator('.desk-poster .desk-bot');
  await expect(piece).toBeVisible();
  await expect(piece.locator('img')).toHaveCSS('animation-name', 'sticker-pop, sticker-float');
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  await piece.hover();
  await page.mouse.down();
  await expect(piece).toHaveClass(/held/);
  const before = await piece.boundingBox();
  await page.mouse.move(before!.x + 12, before!.y + 60, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await piece.boundingBox())!.x).toBeLessThan(before!.x - 20);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(piece.locator('img')).toHaveCSS('animation-name', 'none');
  await expect(piece).toHaveCSS('transform', 'none');
  await page.goto('/guide');
  const menu = page.getByRole('button', { name: 'Open menu' });
  await menu.press('Enter');
  await expect(page.getByRole('button', { name: 'Close menu' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of [
    '/platform',
    '/demo',
    '/guide',
    '/evidence',
    '/dashboard',
    '/setup',
    '/platform/organizations',
  ]) {
    await page.goto(path);
    await expect(page.locator('main h1').first()).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      path,
    ).toBeLessThanOrEqual(375);
    await expect(page.locator('.rise-mask span').first()).toHaveCSS('animation-name', 'none');
  }
});

test('owner downloads both redacted formats across pages and recovers from cancellation and errors', async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(150000);
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  if (!['127.0.0.1', 'localhost'].includes(url.hostname))
    throw Error('Use local disposable PostgreSQL');
  const schema = 'browser_' + randomUUID().replaceAll('-', '');
  const admin = connectDatabase(url.href);
  const sql = connectDatabase(url.href, schema);
  const operator = temporaryOwner();
  const owner = operator.address.toLowerCase();
  const agent = randomUUID(),
    event = randomUUID(),
    connection = randomUUID();
  let mode: 'cancel' | 'fail' | 'limited' | 'ok' = 'cancel';
  const app = buildApp({
    sql,
    signingKey: generateKeyPairSync('ed25519')
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
      .toString(),
    setupSecret: randomBytes(32).toString('hex'),
    publicUrl: 'http://127.0.0.1:3292',
  });
  try {
    await admin`CREATE SCHEMA ${admin(schema)}`;
    await migrate(sql);
    const org = await createOrganization(sql, 'Example');
    await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key) VALUES(${agent},${owner},'Scout','','https://example.org','example')`;
    await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES(${event},${org.organization_id},'{"name":"Docs"}',now()+interval '1 hour')`;
    await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at) VALUES(${connection},${agent},${event},'docs','["github:repo"]','github:private/docs',10,now()+interval '1 hour')`;
    await sql`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason,created_at)
      SELECT gen_random_uuid(),${connection},i::text,'hash','github:repo','private',i%2=0,'sensitive',now()-interval '1 hour' FROM generate_series(1,505) i`;
    app.addHook('onRequest', async (req, reply) => {
      if (!req.url.includes('/export?') || !req.url.includes('cursor=')) return;
      if (mode === 'cancel') await new Promise((resolve) => setTimeout(resolve, 1500));
      if (mode === 'limited') return reply.code(429).send({ error: { message: 'Rate limited' } });
      if (mode === 'fail')
        return reply.code(503).send({ error: { message: 'Test page unavailable' } });
    });
    await app.listen({ host: '127.0.0.1', port: 3292 });
    const res = await signInTestOwner(context, page, baseURL!, operator);
    expect(res?.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const nav = page.getByRole('navigation', { name: 'Owner workspace' });
    for (const title of ['Activity', 'Settings', 'Approvals', 'Developer tools', 'Agents']) {
      await nav.getByRole('link', { name: title, exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
      await expect(page.locator('.desk-heading img')).toHaveCSS(
        'animation-name',
        'sticker-pop, sticker-float',
      );
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('View profile').click();
    await expect(page.getByText(/Export all 505 decisions/)).toBeVisible();
    await page.getByText('Repository summary accuracy', { exact: true }).click();
    await expect(page.getByText('No versioned comparisons in this period.')).toBeVisible();
    const downloads: string[] = [];
    page.on('download', (d) => downloads.push(d.suggestedFilename()));
    await button('Export period as CSV').click();
    await expect(page.getByText(/Preparing 500 of 505/)).toBeVisible();
    await button('Stop after this page').click();
    mode = 'fail';
    await button('Export period as CSV').click();
    await expect(page.getByText('Test page unavailable')).toBeVisible();
    mode = 'limited';
    await button('Export period as CSV').click();
    await expect(page.getByText(/Export limit reached/)).toBeVisible();
    await button('Cancel export').click();
    expect(downloads).toHaveLength(0);
    mode = 'ok';
    await button('30 days').click();
    for (const format of ['JSON', 'CSV']) {
      const pending = page.waitForEvent('download');
      await button('Export period as ' + format).click();
      const result = await pending;
      const data = await readFile(await result.path(), 'utf8');
      expect(data).not.toMatch(/private|sensitive|connection_id/);
      if (format === 'JSON') {
        const records = JSON.parse(data);
        expect(records).toHaveLength(505);
        expect(records.filter((r: { allowed: boolean }) => r.allowed)).toHaveLength(252);
      } else expect(data.split('\r\n')).toHaveLength(506);
    }
    expect(downloads).toHaveLength(2);
    await sql`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason,created_at)
      SELECT gen_random_uuid(),${connection},i::text,'hash','github:repo','private',i%2=0,'sensitive',now()-interval '1 hour' FROM generate_series(506,20007) i`;
    await button('7 days').click();
    await page.getByRole('combobox', { name: 'File' }).selectOption('1', { timeout: 15000 });
    const next = page.waitForEvent('download', { timeout: 15000 });
    await button('Export period as JSON').click();
    const finalFile = await next;
    expect(finalFile.suggestedFilename()).toContain('part-2');
    expect(JSON.parse(await readFile(await finalFile.path(), 'utf8'))).toHaveLength(7);
  } finally {
    await app.close();
    await sql.end();
    await admin`DROP SCHEMA IF EXISTS ${admin(schema)} CASCADE`;
    await admin.end();
  }
});
