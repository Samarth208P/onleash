import { test, expect } from '@playwright/test';
import { randomBytes, randomUUID, generateKeyPairSync } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { buildApp } from '../../apps/api/dist/app.js';
import {
  connectDatabase,
  createOrganization,
  migrate,
  sha256,
} from '../../apps/api/dist/database.js';

test('owner downloads both redacted formats across pages and recovers from cancellation and errors', async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(90000);
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  if (!['127.0.0.1', 'localhost'].includes(url.hostname))
    throw Error('Use local disposable PostgreSQL');
  const schema = 'browser_' + randomUUID().replaceAll('-', '');
  const admin = connectDatabase(url.href);
  const sql = connectDatabase(url.href, schema);
  const token = randomBytes(32).toString('base64url');
  const owner = '0x' + '1'.repeat(40);
  const agent = randomUUID(),
    event = randomUUID(),
    connection = randomUUID();
  let mode: 'cancel' | 'fail' | 'ok' = 'cancel';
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
    await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES (${sha256(token)},${owner},now()+interval '1 hour')`;
    await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key) VALUES(${agent},${owner},'Scout','','https://example.org','example')`;
    await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES(${event},${org.organization_id},'{"name":"Docs"}',now()+interval '1 hour')`;
    await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at) VALUES(${connection},${agent},${event},'docs','["github:repo"]','github:private/docs',10,now()+interval '1 hour')`;
    await sql`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason,created_at)
      SELECT gen_random_uuid(),${connection},i::text,'hash','github:repo','private',i%2=0,'sensitive',now()-interval '1 hour' FROM generate_series(1,505) i`;
    app.addHook('onRequest', async (req, reply) => {
      if (!req.url.includes('/export?') || !req.url.includes('cursor=')) return;
      if (mode === 'cancel') await new Promise((resolve) => setTimeout(resolve, 1500));
      if (mode === 'fail')
        return reply.code(503).send({ error: { message: 'Test page unavailable' } });
    });
    await app.listen({ host: '127.0.0.1', port: 3292 });
    await context.addCookies([
      { url: baseURL!, name: 'leash-platform-owner', value: token, httpOnly: true },
    ]);
    const res = await page.goto('/platform#agents');
    expect(res?.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('View profile').click();
    await expect(page.getByText(/Export all 505 decisions/)).toBeVisible();
    const downloads: string[] = [];
    page.on('download', (d) => downloads.push(d.suggestedFilename()));
    await button('Export period as CSV').click();
    await expect(page.getByText(/Preparing 500 of 505/)).toBeVisible();
    await button('Stop after this page').click();
    mode = 'fail';
    await button('Export period as CSV').click();
    await expect(page.getByText('Test page unavailable')).toBeVisible();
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
  } finally {
    await app.close();
    await sql.end();
    await admin`DROP SCHEMA IF EXISTS ${admin(schema)} CASCADE`;
    await admin.end();
  }
});
