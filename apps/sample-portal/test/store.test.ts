import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { postgresStore } from '../src/server/store.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('portal store with real PostgreSQL', () => {
  const schema = `portal_test_${randomUUID().replaceAll('-', '')}`;
  afterAll(async () => {
    const hosted = /\.(supabase\.co|pooler\.supabase\.com)$/.test(new URL(url!).hostname);
    const admin = postgres(url!, {
      max: 1,
      prepare: false,
      ...(hosted ? { ssl: 'require' as const } : {}),
      onnotice: () => {},
    });
    await admin.unsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  });
  it('creates its own schema, deduplicates deliveries and keeps the newest decision', async () => {
    const store = postgresStore(url!, schema),
      request = randomUUID(),
      first = randomUUID();
    const decision = (issued: number, unlocked: boolean) => ({
      request_id: request,
      run_id: randomUUID(),
      unlocked,
      status: unlocked ? 'eligible' : 'withheld',
      message: unlocked ? 'Eligible' : 'Withheld',
      reference: 'sample',
      issued_at: new Date(issued),
    });
    expect(await store.unlock(request)).toBeNull();
    expect(await store.seen(first)).toBe(false);
    await store.record(first, decision(Date.now(), true));
    expect(await store.seen(first)).toBe(true);
    await store.record(first, decision(Date.now(), true));
    await store.record(randomUUID(), decision(Date.now() - 60000, false));
    expect(await store.unlock(request)).toMatchObject({ unlocked: true, status: 'eligible' });
    await store.record(randomUUID(), decision(Date.now() + 1000, false));
    expect(await store.unlock(request)).toMatchObject({ unlocked: false });
  });
});
