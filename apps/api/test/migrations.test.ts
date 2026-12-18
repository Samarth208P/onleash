import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assertMigrationReady,
  bundledMigrations,
  connectDatabase,
  isCompatibleLedger,
  migrate,
  type Database,
} from '../src/database.js';

describe('migration ledger compatibility', () => {
  const expected = [
    { version: 1, checksum: 'a' },
    { version: 2, checksum: 'b' },
  ];

  it('ships 0001 through 0011 in order with stable checksums', () => {
    const migrations = bundledMigrations();
    expect(migrations.map((item) => item.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(migrations.every((item) => /^[0-9a-f]{64}$/.test(item.checksum))).toBe(true);
    expect(bundledMigrations()).toBe(migrations);
  });

  it('accepts only the exact bundled list', () => {
    expect(isCompatibleLedger(expected, expected)).toBe(true);
    expect(isCompatibleLedger(expected.slice(0, 1), expected)).toBe(false);
    expect(isCompatibleLedger([...expected, { version: 3, checksum: 'c' }], expected)).toBe(false);
    expect(isCompatibleLedger([expected[0]!, { version: 2, checksum: 'x' }], expected)).toBe(false);
    expect(isCompatibleLedger([expected[1]!, expected[0]!], expected)).toBe(false);
  });
});

const databaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!databaseUrl)('PostgreSQL migration upgrade', () => {
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  let admin: Database;
  let sql: Database;
  const ready = () => assertMigrationReady(sql, new AbortController().signal);

  beforeAll(async () => {
    admin = connectDatabase(databaseUrl!);
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    sql = connectDatabase(databaseUrl!, schema);
  });
  afterAll(async () => {
    await sql?.end({ timeout: 1 });
    await admin?.unsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin?.end({ timeout: 1 });
  });

  it('upgrades a database that only has 0001 and then reports ready', async () => {
    const [first] = bundledMigrations();
    await sql.begin(async (tx) => {
      await tx`CREATE TABLE leash_migrations (version integer PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`;
      await tx.unsafe(first!.migration);
      await tx`INSERT INTO leash_migrations(version, checksum) VALUES (1, ${first!.checksum})`;
    });
    await expect(ready()).rejects.toThrow('Incompatible');
    await migrate(sql);
    await migrate(sql); // replay is a no-op
    await expect(ready()).resolves.toBeUndefined();
    const tables = await sql<
      { table_name: string }[]
    >`SELECT table_name FROM information_schema.tables
      WHERE table_schema = ${schema} AND table_name IN ('consent_records', 'github_install_nonces', 'github_installations')`;
    expect(tables).toHaveLength(3);
  });

  it('refuses a ledger with a migration this build does not ship', async () => {
    await sql`INSERT INTO leash_migrations(version, checksum) VALUES (99, 'future')`;
    await expect(migrate(sql)).rejects.toThrow('does not ship');
    await expect(ready()).rejects.toThrow('Incompatible');
    await sql`DELETE FROM leash_migrations WHERE version = 99`;
    await expect(ready()).resolves.toBeUndefined();
  });
});
