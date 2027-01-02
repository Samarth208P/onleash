import { randomUUID } from 'node:crypto';
import { requestContentRetention } from '../src/qualification-retention.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assertMigrationReady,
  bundledMigrations,
  connectDatabase,
  isCompatibleLedger,
  migrate,
  sha256,
  type Database,
} from '../src/database.js';

describe('migration ledger compatibility', () => {
  const expected = [
    { version: 1, checksum: 'a' },
    { version: 2, checksum: 'b' },
  ];

  it('ships 0001 through 0047 in order with stable checksums', () => {
    const migrations = bundledMigrations();
    expect(migrations.map((item) => item.version)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26,
      27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47,
    ]);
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

  it('preserves active and expired replay keys until a cleared batch removes the originals', async () => {
    const upgrade = 'test_' + randomUUID().replaceAll('-', '');
    await admin`CREATE SCHEMA ${admin(upgrade)}`;
    const db = connectDatabase(databaseUrl!, upgrade);
    const org = randomUUID();
    try {
      await db.begin(async (tx) => {
        const migrations = bundledMigrations();
        for (const m of migrations.slice(0, 41)) await tx.unsafe(m.migration);
        await tx`INSERT INTO organizations(id,name,api_key_hash) VALUES (${org},'Test','test')`;
        for (const key of ['active-key', 'expired-key']) {
          await tx`INSERT INTO agent_requests(id,organization_id,input,state,idempotency_key,input_hash,setup_token_hash,setup_expires_at,deadline)
            VALUES (gen_random_uuid(),${org},'{}','completed',${key},'hash',${key},now()-interval '15 days',now()-interval '15 days')`;
        }
        await tx`UPDATE agent_requests SET input=NULL WHERE idempotency_key='expired-key'`;
        await tx.unsafe(migrations[41]!.migration);
      });
      const expected = ['active-key', 'expired-key'].map((key) => ({
        idempotency_key: key,
        key_digest: sha256(org + ':' + key),
      }));
      expect(
        await db`SELECT idempotency_key,key_digest FROM agent_requests ORDER BY idempotency_key`,
      ).toEqual(expected);
      expect(await requestContentRetention(db, org)).toEqual({ applied: false, requests: 2 });
      await expect(requestContentRetention(db, org, { mode: 'apply' })).rejects.toThrow('hold');
      const apply = () =>
        requestContentRetention(db, org, { mode: 'apply', hold: false, batch: 1 });
      expect(await apply()).toEqual({ applied: true, requests: 1 });
      expect(await apply()).toEqual({ applied: true, requests: 1 });
      expect(await apply()).toEqual({ applied: true, requests: 0 });
      expect(
        await db`SELECT key_digest FROM agent_requests WHERE input IS NULL AND idempotency_key IS NULL ORDER BY setup_token_hash`,
      ).toEqual(expected.map(({ key_digest }) => ({ key_digest })));
    } finally {
      await db.end();
      await admin`DROP SCHEMA ${admin(upgrade)} CASCADE`;
    }
  });

  it('backfills historical delivery acknowledgements without changing pending deliveries', async () => {
    const rollback = new Error('discard delivery upgrade fixture');
    await expect(
      sql.begin(async (tx) => {
        const migrations = bundledMigrations();
        for (const migration of migrations.slice(0, 30)) await tx.unsafe(migration.migration);
        const org = randomUUID(),
          request = randomUUID();
        await tx`INSERT INTO organizations(id,name,api_key_hash) VALUES (${org},'Retention','test')`;
        await tx`INSERT INTO agent_requests(id,organization_id,input,state,idempotency_key,input_hash,setup_token_hash,setup_expires_at,deadline)
        VALUES (${request},${org},'{}','completed','create','input','token',now(),now())`;
        for (const state of ['delivered', 'pending', 'dead']) {
          const run = randomUUID();
          await tx`INSERT INTO check_runs(id,request_id,checks,idempotency_key,input_hash,state)
          VALUES (${run},${request},'[]',${run},'input','completed')`;
          await tx`INSERT INTO outbox(id,request_id,run_id,url,envelope,state,created_at,next_attempt_at)
          VALUES (gen_random_uuid(),${request},${run},'https://receiver.example/hooks','{}',${state},now()-interval '16 days',now()-interval '15 days')`;
        }
        await tx.unsafe(migrations[30]!.migration);
        expect(
          await tx`SELECT state,delivered_at=next_attempt_at AS historical,content_expired_at FROM outbox ORDER BY state`,
        ).toEqual([
          { state: 'dead', historical: null, content_expired_at: null },
          { state: 'delivered', historical: true, content_expired_at: null },
          { state: 'pending', historical: null, content_expired_at: null },
        ]);
        await tx`UPDATE outbox SET state='delivered',next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='pending'`;
        expect(
          await tx`SELECT count(*)::int AS n FROM outbox WHERE state='delivered' AND delivered_at<next_attempt_at`,
        ).toEqual([{ n: 1 }]);
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  });
  it('backfills previous removals without blocking a rejoined user or revoking a fresh grant', async () => {
    const rollback = new Error('discard upgrade fixture');
    await expect(
      sql.begin(async (tx) => {
        const migrations = bundledMigrations();
        for (const m of migrations.slice(0, 13)) await tx.unsafe(m.migration);
        const org = randomUUID(),
          event = randomUUID();
        await tx`INSERT INTO organizations(id,name,api_key_hash) VALUES (${org},'Test','test')`;
        await tx`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES (${event},${org},'{}',now()+interval '1 hour')`;
        for (const subject of ['removed', 'rejoined', 'unrelated']) {
          const account = randomUUID();
          await tx`INSERT INTO platform_accounts(id,subject) VALUES (${account},${subject})`;
          if (subject === 'rejoined')
            await tx`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${org},${subject},'member')`;
          await tx`INSERT INTO platform_team_history(organization_id,actor,operation,target,allowed,created_at) VALUES (${org},${subject},'remove',${account},${subject !== 'unrelated'},now()-interval '1 hour')`;
          for (const age of [0, 2]) {
            const agent = randomUUID();
            await tx`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key) VALUES (${agent},${subject},'Test','','',${agent})`;
            await tx`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at,created_at)
 VALUES (gen_random_uuid(),${agent},${event},'read','[]','test',1,now()+interval '1 day',now()-${age}*interval '1 hour')`;
          }
        }
        await tx.unsafe(migrations[13]!.migration);
        expect(await tx`SELECT subject FROM platform_removed_members`).toEqual([
          { subject: 'removed' },
        ]);
        expect(
          await tx`SELECT a.owner,count(*)::int AS active FROM platform_connections c JOIN platform_agents a ON a.id=c.agent_id WHERE c.revoked_at IS NULL GROUP BY a.owner ORDER BY a.owner`,
        ).toEqual([
          { owner: 'rejoined', active: 1 },
          { owner: 'unrelated', active: 2 },
        ]);
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  });
  it.each([11, 15, 16, 27, 28, 29, 38, 39, 40])(
    'preserves workspace ownership and counts upgrading from %i',
    async (version) => {
      const name = 'upgrade_' + randomUUID().replaceAll('-', '');
      await admin`CREATE SCHEMA ${admin(name)}`;
      const db = connectDatabase(databaseUrl!, name);
      const ids = [randomUUID(), randomUUID()];
      try {
        await db.begin(async (tx) => {
          await tx`CREATE TABLE leash_migrations(version integer PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())`;
          for (const migration of bundledMigrations().slice(0, version)) {
            await tx.unsafe(migration.migration);
            await tx`INSERT INTO leash_migrations(version,checksum) VALUES (${migration.version},${migration.checksum})`;
          }
          for (const [index, id] of ids.entries()) {
            const subject = 'owner-' + index;
            await tx`INSERT INTO organizations(id,name,api_key_hash) VALUES (${id},${subject},${randomUUID()})`;
            await tx`INSERT INTO platform_accounts(subject) VALUES (${subject})`;
            await tx`INSERT INTO platform_organization_owners(owner,organization_id) VALUES (${subject},${id})`;
            if (version >= 12)
              await tx`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${id},${subject},'owner')`;
            await tx`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES (gen_random_uuid(),${id},'{}',now()+interval '1 hour')`;
          }
          if (version >= 12)
            await tx`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${ids[0]!},'owner-1','member')`;
          await tx`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key)
            VALUES (gen_random_uuid(),'owner-0','Existing','','','previous')`;
          await tx`UPDATE platform_agents SET public_key='current' WHERE owner='owner-0'`;
        });
        for (let pass = 0; pass < 2; pass++) {
          await migrate(db);
          await assertMigrationReady(db, new AbortController().signal);
          expect(
            await db`SELECT fingerprint,retired_at IS NULL AS active FROM platform_agent_keys ORDER BY public_key`,
          ).toEqual([
            { fingerprint: sha256('current'), active: true },
            { fingerprint: sha256('previous'), active: false },
          ]);
          expect(
            await db`SELECT organization_id,subject FROM platform_memberships WHERE role='owner' ORDER BY subject`,
          ).toEqual(ids.map((organization_id, i) => ({ organization_id, subject: 'owner-' + i })));
          expect(
            await db`SELECT organization_id,subject,role FROM platform_memberships WHERE role<>'owner'`,
          ).toEqual(
            version >= 12 ? [{ organization_id: ids[0], subject: 'owner-1', role: 'member' }] : [],
          );
          expect(
            await db`SELECT o.id,(SELECT count(*)::int FROM platform_events e WHERE e.organization_id=o.id) AS events FROM organizations o ORDER BY name`,
          ).toEqual(ids.map((id) => ({ id, events: 1 })));
        }
      } finally {
        await db.end({ timeout: 1 });
        await admin`DROP SCHEMA ${admin(name)} CASCADE`;
      }
    },
    30000,
  );

  it('rejects an unexpected effective schema before creating the ledger', async () => {
    const missing = 'missing_' + randomUUID().replaceAll('-', '');
    const db = connectDatabase(databaseUrl!, missing);
    try {
      await expect(migrate(db)).rejects.toThrow('Unexpected database schema');
      await expect(assertMigrationReady(db, new AbortController().signal)).rejects.toThrow(
        'Unexpected database schema',
      );
    } finally {
      await db.end();
    }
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
