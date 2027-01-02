import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import { connectDatabase, migrate, pruneExpired } from '../src/database.js';
import { checkServicePrivileges } from '../src/service-binding.js';

const url = process.env.TEST_DATABASE_URL;
const local = url && ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
// Only replay the grant statements in an isolated schema with a transaction-local test role.
it.skipIf(!local)(
  'grants runtime use of application tables without unrelated data or mutable history',
  async () => {
    const suffix = randomUUID().replaceAll('-', '');
    const schema = 'test_' + suffix;
    const role = 'runtime_' + suffix;
    const admin = connectDatabase(url!);
    const sql = connectDatabase(url!, schema);
    const rollback = new Error('roll back disposable role');
    try {
      await admin`CREATE SCHEMA ${admin(schema)}`;
      await migrate(sql);
      await sql`CREATE TABLE unrelated (id int)`;
      const bootstrap = readFileSync(new URL('../local-bootstrap.mjs', import.meta.url), 'utf8');
      const hosted = readFileSync(new URL('../../../supabase/harden.sql', import.meta.url), 'utf8');
      for (const [text, name, original] of [
        [bootstrap, 'public', 'onleash_runtime'],
        [hosted, 'leash', 'leash_app'],
      ] as const) {
        const grants =
          text.match(
            /(?:GRANT|REVOKE) [^;\n\x60]*? (?:TO|FROM) (?:onleash_runtime|leash_app)(?=[;\x60])/g,
          ) ?? [];
        expect(grants.length).toBeGreaterThanOrEqual(7);
        try {
          await sql.begin(async (tx) => {
            await tx`CREATE ROLE ${tx(role)} NOLOGIN`;
            for (const statement of grants) {
              if (statement.includes(' ON SCHEMA ')) continue;
              await tx.unsafe(
                statement
                  .replaceAll('SCHEMA ' + name, 'SCHEMA ' + schema)
                  .replaceAll(name + '.', schema + '.')
                  .replaceAll(original, role),
              );
            }
            if (name === 'leash') {
              const policies = hosted.slice(hosted.indexOf('DO $$'), hosted.indexOf('COMMIT;'));
              await tx.unsafe(
                policies
                  .replaceAll("'leash'::regnamespace", "'" + schema + "'::regnamespace")
                  .replaceAll('leash.', schema + '.')
                  .replaceAll(original, role),
              );
              const coverage =
                await tx`SELECT relname,relrowsecurity FROM pg_class WHERE relnamespace=${schema}::regnamespace AND relkind='r'`;
              expect(coverage.length).toBeGreaterThan(30);
              for (const table of coverage)
                expect(table.relrowsecurity, table.relname).toBe(table.relname !== 'unrelated');
            }
            const rows = await tx`SELECT tablename,
           has_table_privilege(${role},format('%I.%I',schemaname,tablename),'SELECT') AS readable,
           has_table_privilege(${role},format('%I.%I',schemaname,tablename),'UPDATE') AS editable,
           has_table_privilege(${role},format('%I.%I',schemaname,tablename),'DELETE') AS removable
           FROM pg_tables WHERE schemaname=${schema}`;
            expect(rows.length).toBeGreaterThan(30);
            for (const row of rows) {
              expect(row.readable, row.tablename).toBe(
                !['unrelated', 'platform_registration_reviews'].includes(row.tablename),
              );
              if (
                [
                  'unrelated',
                  'leash_migrations',
                  'platform_dispatch_events',
                  'platform_workspace_controls',
                  'platform_research_evidence',
                  'platform_action_reviews',
                  'platform_recovery_events',
                  'platform_provider_suspensions',
                  'platform_registration_reviews',
                  'platform_execution_usage',
                  'platform_organization_owners',
                  'platform_github_bindings',
                  'platform_github_deliveries',
                  'platform_decisions',
                  'platform_action_receipts',
                  'platform_action_transitions',
                  'platform_agent_audit',
                  'platform_team_history',
                ].includes(row.tablename)
              ) {
                expect(row.editable).toBe(false);
                expect(row.removable).toBe(false);
              }
            }
            expect(rows.find((row) => row.tablename === 'challenges')?.removable).toBe(true);
            await tx`GRANT USAGE ON SCHEMA ${tx(schema)} TO ${tx(role)}`;
            const org = randomUUID(),
              request = randomUUID(),
              expired = randomUUID(),
              live = randomUUID();
            await tx`INSERT INTO organizations(id,name,api_key_hash) VALUES (${org},'Test',${org})`;
            await tx`INSERT INTO agent_requests(id,organization_id,input,state,idempotency_key,input_hash,setup_token_hash,setup_expires_at,deadline)
              VALUES (${request},${org},'{}','participant_action_required',${request},'input',${request},now(),now())`;
            await tx`INSERT INTO challenges(id,request_id,kind,data,expires_at) VALUES
              (${expired},${request},'wallet','{}',now()-interval '2 hours'),(${live},${request},'wallet','{}',now()+interval '1 hour')`;
            await tx`UPDATE agent_requests SET deadline=now()-interval '15 days',setup_expires_at=now()-interval '15 days'`;
            await tx`SET LOCAL ROLE ${tx(role)}`;
            await tx`DO $$ BEGIN
              UPDATE agent_requests SET input=NULL;
              RAISE EXCEPTION 'Runtime role cleared request content';
            EXCEPTION WHEN check_violation THEN NULL;
            END $$`;
            await tx`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key)
              VALUES (gen_random_uuid(),'owner','Agent','','','original')`;
            await tx`UPDATE platform_agents SET public_key='replacement' WHERE public_key='original'`;
            await tx`INSERT INTO platform_agent_keys(agent_id,public_key,valid_from,retired_at)
              SELECT id,'aged',now()-interval '32 days',now()-interval '31 days' FROM platform_agents`;
            await tx`DO $$ BEGIN
              UPDATE platform_agent_keys SET agent_id=NULL,public_key=NULL,valid_from=NULL,retired_at=NULL
                WHERE public_key='aged';
              RAISE EXCEPTION 'Runtime role cleared key history';
            EXCEPTION WHEN check_violation THEN NULL;
            END $$`;
            expect(
              await tx`SELECT id FROM platform_agent_keys WHERE retired_at IS NOT NULL`,
            ).toHaveLength(2);
            await tx`INSERT INTO platform_github_budgets(installation_id,window_start) VALUES ('11',now()-interval '15 days')`;
            expect(await pruneExpired(tx, 1)).toBe(2);
            expect(await tx`SELECT installation_id FROM platform_github_budgets`).toEqual([]);
            expect(await tx`SELECT id FROM challenges`).toEqual([{ id: live }]);
            await tx`SELECT id FROM platform_github_bindings FOR SHARE`;
            expect(
              (
                await tx`SELECT has_table_privilege(current_user,'platform_dispatch_events','INSERT') AS allowed`
              )[0]?.allowed,
            ).toBe(false);
            expect(
              (
                await tx`SELECT has_table_privilege(current_user,'platform_workspace_controls','INSERT') AS allowed`
              )[0]?.allowed,
            ).toBe(false);
            expect(
              (
                await tx`SELECT has_table_privilege(current_user,'platform_research_evidence','INSERT') AS allowed`
              )[0]?.allowed,
            ).toBe(false);
            expect((await tx`SELECT workspace_suspended(gen_random_uuid()) AS held`)[0]?.held).toBe(
              false,
            );
            const columns = await tx`SELECT column_name FROM information_schema.column_privileges
              WHERE table_schema=${schema} AND table_name='platform_github_bindings'
                AND grantee=current_user AND privilege_type='UPDATE'`;
            expect(columns.map((row) => row.column_name)).toEqual(['revoked_at']);
            throw rollback;
          });
        } catch (error) {
          if (error !== rollback) throw error;
        }
      }
    } finally {
      await sql.end();
      await admin`DROP SCHEMA IF EXISTS ${admin(schema)} CASCADE`;
      await admin.end();
    }
  },
);

it.skipIf(!local)('isolates API and worker authority on a fresh database', async () => {
  const suffix = randomUUID().replaceAll('-', '');
  const schema = 'test_' + suffix,
    api = 'api_' + suffix,
    worker = 'worker_' + suffix;
  const sql = connectDatabase(url!, schema);
  const grants = readFileSync(
    new URL('../../../scripts/service-grants.sql', import.meta.url),
    'utf8',
  )
    .replaceAll('onleash_api', api)
    .replaceAll('onleash_worker', worker)
    .replace(/\bleash\b/g, schema);
  const fixture = readFileSync(new URL('./service-grant-fixture.sql', import.meta.url), 'utf8')
    .replaceAll('onleash_api', api)
    .replaceAll('onleash_worker', worker);
  const rollback = Error('discard test roles');
  try {
    await sql`CREATE SCHEMA ${sql(schema)}`;
    await migrate(sql);
    await expect(
      sql.begin(async (tx) => {
        await tx`CREATE ROLE ${tx(api)} NOLOGIN NOINHERIT`;
        await tx`CREATE ROLE ${tx(worker)} NOLOGIN NOINHERIT`;
        // Role names are generated from UUIDs. Each rejected setup rolls back independently.
        for (const role of [api, worker]) {
          for (const setup of [
            `ALTER ROLE ${role} INHERIT`,
            `ALTER ROLE ${role} CREATEDB`,
            `ALTER ROLE ${role} CREATEROLE`,
            `ALTER ROLE ${role} BYPASSRLS`,
            `ALTER ROLE ${role} REPLICATION`,
            `ALTER ROLE ${role} SUPERUSER`,
            `GRANT pg_read_all_data TO ${role}`,
            `ALTER TABLE leash_migrations OWNER TO ${role}`,
          ]) {
            await expect(
              tx.savepoint(async (nested) => {
                await nested.unsafe(setup);
                await nested.unsafe(grants);
              }),
            ).rejects.toMatchObject({ code: '42501', message: 'Unsafe service role' });
          }
        }
        await tx.unsafe(grants);
        await tx.unsafe(grants);
        await tx.unsafe(fixture);
        const monitor = 'monitor_' + suffix;
        const monitorGrants = readFileSync(
          new URL('../../../scripts/dispatch-monitor-grants.sql', import.meta.url),
          'utf8',
        )
          .replaceAll('onleash_monitor', monitor)
          .replace(/\bleash\b/g, schema);
        const dispatch = readFileSync(
          new URL('../../../scripts/dispatch-status.sql', import.meta.url),
          'utf8',
        );
        await tx`CREATE ROLE ${tx(monitor)} NOLOGIN NOINHERIT`;
        await tx.unsafe(monitorGrants);
        await tx`SET LOCAL ROLE ${tx(monitor)}`;
        const [snapshot] = await tx.unsafe(dispatch);
        expect(snapshot!.status).toEqual({ dispatch_warning: false, stalled: false });
        for (const forbidden of [
          'SELECT body FROM platform_actions',
          'SELECT repo FROM platform_actions',
          'SELECT token_hash FROM platform_actions',
          'SELECT token_hash FROM platform_sessions',
          'UPDATE platform_actions SET state = state',
          'DELETE FROM platform_action_transitions',
        ]) {
          await expect(
            tx.savepoint(async (nested) => {
              await nested.unsafe(forbidden);
            }),
            forbidden,
          ).rejects.toMatchObject({ code: '42501' });
        }
        await tx`RESET ROLE`;
        for (const role of [api, worker]) {
          await tx`SET LOCAL ROLE ${tx(role)}`;
          await tx`SELECT version FROM leash_migrations`;
          const service = role === api ? 'api' : 'worker';
          await checkServicePrivileges(tx, service);
          await expect(
            checkServicePrivileges(tx, service === 'api' ? 'worker' : 'api'),
          ).rejects.toThrow('privileges');
          expect(
            (
              await tx`SELECT
          has_schema_privilege(current_user,current_schema(),'CREATE') AS ddl,
          has_table_privilege('leash_migrations','UPDATE') AS ledger,
          has_table_privilege('platform_action_receipts','INSERT') AS receipt,
          has_table_privilege('platform_passkeys','SELECT') AS passkeys,
          has_table_privilege('platform_sessions','INSERT') AS login,
          has_column_privilege('platform_registration_reviews','marker','SELECT') AS review_lookup,
          has_column_privilege('platform_registration_reviews','case_ref','SELECT') AS private_case,
          has_table_privilege('platform_registration_reviews','INSERT,UPDATE,DELETE,TRUNCATE') AS alter_reviews,
          has_table_privilege('platform_actions','INSERT') AS propose,
          has_table_privilege('platform_execution_usage','INSERT') AS charge,
          has_table_privilege('platform_dispatch_events','INSERT') AS dispatch`
            )[0],
          ).toEqual({
            ddl: false,
            ledger: false,
            receipt: role === worker,
            passkeys: role === api,
            login: role === api,
            review_lookup: role === api,
            private_case: false,
            alter_reviews: false,
            propose: role === api,
            charge: role === worker,
            dispatch: false,
          });
          expect(
            (
              await tx`SELECT has_table_privilege('platform_provider_suspensions','INSERT') AS allowed`
            )[0]?.allowed,
          ).toBe(false);
          if (role === worker) {
            expect(await pruneExpired(tx)).toBe(0);
            await tx`SELECT id FROM organizations FOR SHARE`;
            await expect(
              tx.savepoint(async (nested) => {
                await nested`UPDATE organizations SET created_at=now()`;
              }),
            ).rejects.toMatchObject({ code: '23514' });
            await tx`SELECT token_hash FROM platform_tokens FOR SHARE`;
            await tx`SELECT id FROM platform_agents FOR SHARE`;
            await tx`SELECT id FROM platform_events FOR SHARE`;
            await tx`SELECT id FROM platform_github_bindings FOR SHARE`;
            await tx`SELECT singleton FROM platform_action_cursor FOR UPDATE`;
            await tx`SELECT id FROM platform_actions WHERE NOT workspace_suspended(organization_id) FOR UPDATE SKIP LOCKED`;
          } else {
            await tx`SELECT t.token_hash FROM platform_agents a
              JOIN platform_connections c ON c.agent_id=a.id
              JOIN platform_events e ON e.id=c.event_id
              JOIN organizations o ON o.id=e.organization_id
              JOIN platform_github_bindings b ON b.organization_id=o.id
              JOIN platform_tokens t ON t.connection_id=c.id
              FOR SHARE OF a,c,e,o,b FOR UPDATE OF t`;
            await tx`INSERT INTO organizations(id,name,api_key_hash) VALUES (gen_random_uuid(),'Fixture','fixture')`;
          }
          await tx`RESET ROLE`;
          const changes =
            role === api
              ? [
                  'GRANT INSERT (receipt) ON platform_action_receipts TO',
                  'GRANT INSERT (organization_id) ON platform_execution_usage TO',
                  'GRANT UPDATE (attempts) ON platform_notifications TO',
                  'REVOKE DELETE ON platform_custom_roles FROM',
                ]
              : [
                  'GRANT INSERT (owner) ON platform_sessions TO',
                  'GRANT SELECT (owner) ON platform_sessions TO',
                  'GRANT SELECT (message) ON platform_challenges TO',
                  'GRANT UPDATE (owner) ON platform_sessions TO',
                  'GRANT SELECT (api_key_hash) ON organizations TO',
                  'GRANT SELECT ON platform_provider_suspensions TO',
                  'GRANT SELECT ON platform_passkeys TO',
                  'GRANT SELECT (subject) ON platform_accounts TO',
                  'GRANT SELECT (provider_id) ON platform_identities TO',
                  'REVOKE SELECT (session_id) ON platform_codes FROM',
                  'REVOKE UPDATE (expires_at) ON platform_challenges FROM',
                  'GRANT UPDATE (target_hash) ON platform_notifications TO',
                  'GRANT SELECT ON platform_custom_roles TO',
                  'REVOKE UPDATE (attempts) ON platform_notifications FROM',
                ];
          for (const change of [
            'GRANT UPDATE (checksum) ON leash_migrations TO',
            'GRANT INSERT (version) ON leash_migrations TO',
            'GRANT TRIGGER ON leash_migrations TO',
            'GRANT UPDATE (receipt) ON platform_action_receipts TO',
            'GRANT DELETE ON platform_execution_usage TO',
            ...changes,
          ]) {
            await expect(
              tx.savepoint(async (nested) => {
                await nested.unsafe(change + ' ' + role);
                await nested`SET LOCAL ROLE ${nested(role)}`;
                await checkServicePrivileges(nested, service);
              }),
              change,
            ).rejects.toThrow('Unexpected service privileges');
          }
          // A grant review can go stale if ownership changes after provisioning.
          await expect(
            tx.savepoint(async (nested) => {
              await nested`CREATE TABLE binding_drift (id integer)`;
              await nested`ALTER TABLE binding_drift OWNER TO ${nested(role)}`;
              await nested`SET LOCAL ROLE ${nested(role)}`;
              await checkServicePrivileges(nested, service);
            }),
          ).rejects.toThrow('Unexpected service privileges');
        }
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  } finally {
    await sql`DROP SCHEMA IF EXISTS ${sql(schema)} CASCADE`;
    await sql.end();
  }
});
