import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { connectDatabase, migrate } from './dist/database.js';

// Administrator access exists only during bootstrap of the local Compose database.
const sql = connectDatabase(process.env.DATABASE_URL);
try {
  const password = (await readFile('/keys/db', 'utf8')).trim();
  if (!/^[a-f0-9]{64}$/.test(password)) throw Error('Invalid generated password');
  await migrate(sql);
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(707184002)`;
    if (!(await tx`SELECT 1 FROM pg_roles WHERE rolname='onleash_runtime'`).length)
      await tx`CREATE ROLE onleash_runtime LOGIN`;
    // PostgreSQL role DDL does not accept bound parameters. Only generated hex is allowed.
    await tx.unsafe(
      "ALTER ROLE onleash_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD '" +
        password +
        "'",
    );
    await tx`REVOKE CREATE ON SCHEMA public FROM PUBLIC, onleash_runtime`;
    await tx`GRANT USAGE ON SCHEMA public TO onleash_runtime`;
    await tx`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO onleash_runtime`;
    await tx`GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO onleash_runtime`;
    await tx`REVOKE INSERT,UPDATE,DELETE ON leash_migrations FROM onleash_runtime`;
    await tx`REVOKE UPDATE,DELETE ON platform_agent_audit,platform_decisions,platform_action_transitions,platform_action_receipts FROM onleash_runtime`;
    await tx`REVOKE DELETE ON platform_actions,platform_action_attempts,platform_agent_keys,platform_connections FROM onleash_runtime`;
    await tx`ALTER ROLE onleash_runtime SET idle_in_transaction_session_timeout='45s'`;
    await tx`ALTER ROLE onleash_runtime SET statement_timeout='30s'`;
  });
  process.stdout.write('Local migrations and restricted runtime grants ready.\n');
} catch {
  process.stderr.write(
    'Local database bootstrap failed. Check database access, key volume and migration ledger.\n',
  );
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
