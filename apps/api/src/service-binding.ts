import type { TransactionSql } from 'postgres';
import {
  bundledMigrations,
  connectDatabase,
  isCompatibleLedger,
  sha256,
  type Database,
} from './database.js';

type Service = 'api' | 'worker';

// Compare against the migration project's target without sharing its login.
export function neonEndpointFingerprint(value: string): string {
  if (URL.canParse(value)) {
    const url = new URL(value);
    if (
      ['postgres:', 'postgresql:'].includes(url.protocol) &&
      url.hostname.endsWith('.neon.tech') &&
      !url.hostname.split('.')[0]?.endsWith('-pooler') &&
      url.pathname === '/neondb' &&
      !url.hash &&
      [...url.searchParams].every(
        ([name, option]) =>
          url.searchParams.getAll(name).length === 1 &&
          ((name === 'sslmode' && ['require', 'verify-full'].includes(option)) ||
            (name === 'channel_binding' && option === 'require')),
      )
    )
      return sha256(url.hostname + ':' + (url.port || '5432') + url.pathname);
  }
  throw Error('Invalid Neon endpoint');
}

export async function checkServicePrivileges(tx: TransactionSql, service: Service) {
  const [row] = await tx`SELECT
    has_table_privilege('platform_sessions','INSERT') AS login,
    has_table_privilege('platform_action_receipts','INSERT') AS receipt,
    has_table_privilege('platform_execution_usage','INSERT') AS charge,
    has_table_privilege('agent_requests','DELETE') OR
      has_table_privilege('leash_migrations','INSERT,UPDATE,DELETE,TRUNCATE') OR
      has_schema_privilege(current_schema(),'CREATE') OR
      EXISTS (
        SELECT FROM pg_catalog.pg_shdepend
        WHERE refclassid = 'pg_catalog.pg_authid'::regclass
          AND refobjid = current_user::regrole AND deptype = 'o'
      ) AS elevated
    `;
  if (
    !row ||
    row.elevated ||
    row.login !== (service === 'api') ||
    row.receipt !== (service === 'worker') ||
    row.charge !== (service === 'worker')
  )
    throw Error('Unexpected service privileges');
}

export async function verifyServiceBinding(service: Service, endpoint: string) {
  const url = process.env.DATABASE_URL;
  if (
    !url ||
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.LEASH_MIGRATION_DATABASE_URL ||
    neonEndpointFingerprint(url) !== endpoint ||
    process.env.DATABASE_SCHEMA !== 'leash' ||
    process.env.ONLEASH_ACTIONS_ENABLED !== 'false'
  )
    throw Error('Service configuration mismatch');
  const sql = connectDatabase(url, 'leash');
  try {
    return await verifyServiceDatabase(sql, service);
  } finally {
    await sql.end({ timeout: 2 });
  }
}

export async function verifyServiceDatabase(sql: Database, service: Service) {
  const ledger = bundledMigrations();
  if (!ledger.length) throw Error('Missing service ledger');
  await sql.begin('read only', async (tx) => {
    await tx`SET LOCAL statement_timeout = '4s'`;
    const [identity] = await tx`SELECT current_user=session_user
        AND current_user=${'onleash_' + service} AND current_schema()='leash'
        AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit)
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE member=r.oid)
        AS valid FROM pg_catalog.pg_roles r WHERE rolname=current_user`;
    if (!identity?.valid) throw Error('Service identity mismatch');
    const rows = await tx<{ version: number; checksum: string }[]>`
        SELECT version,checksum FROM leash_migrations ORDER BY version LIMIT ${ledger.length + 1}`;
    if (!isCompatibleLedger(rows, ledger)) throw Error('Service ledger mismatch');
    await checkServicePrivileges(tx, service);
  });
  return ledger.length;
}
