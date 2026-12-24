import type { TransactionSql } from 'postgres';
import { connectDatabase, isCompatibleLedger, sha256 } from './database.js';

type Service = 'api' | 'worker';

// Compare against the migration project's target without sharing its login.
export function stagingEndpoint(value: string): string {
  if (URL.canParse(value)) {
    const url = new URL(value);
    if (
      ['postgres:', 'postgresql:'].includes(url.protocol) &&
      url.hostname.endsWith('.neon.tech') &&
      !url.hostname.split('.')[0]?.endsWith('-pooler') &&
      url.pathname === '/neondb' &&
      !url.hash &&
      [...url.searchParams.keys()].every((name) => ['sslmode', 'channel_binding'].includes(name))
    )
      return sha256(url.hostname + ':' + (url.port || '5432') + url.pathname);
  }
  throw Error('Invalid staging endpoint');
}

export async function checkStagingPrivileges(tx: TransactionSql, service: Service) {
  const [row] = await tx`SELECT
    has_table_privilege('platform_sessions','INSERT') AS login,
    has_table_privilege('platform_action_receipts','INSERT') AS receipt,
    has_table_privilege('platform_execution_usage','INSERT') AS charge,
    has_table_privilege('agent_requests','DELETE') OR
      has_table_privilege('leash_migrations','INSERT,UPDATE,DELETE,TRUNCATE') OR
      has_schema_privilege(current_schema(),'CREATE') AS elevated
    `;
  if (
    !row ||
    row.elevated ||
    row.login !== (service === 'api') ||
    row.receipt !== (service === 'worker') ||
    row.charge !== (service === 'worker')
  )
    throw Error('Unexpected staging privileges');
}

export async function verifyStagingBinding(
  service: Service,
  endpoint: string,
  ledger: readonly { version: number; checksum: string }[],
) {
  const url = process.env.DATABASE_URL;
  if (
    !url ||
    stagingEndpoint(url) !== endpoint ||
    process.env.DATABASE_SCHEMA !== 'leash' ||
    process.env.ONLEASH_ACTIONS_ENABLED !== 'false' ||
    !ledger.length
  )
    throw Error('Staging configuration mismatch');
  const sql = connectDatabase(url, 'leash');
  try {
    await sql.begin('read only', async (tx) => {
      await tx`SET LOCAL statement_timeout = '4s'`;
      const [identity] = await tx`SELECT current_user=session_user
        AND current_user=${'onleash_' + service} AND current_schema()='leash'
        AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit)
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE member=r.oid)
        AS valid FROM pg_catalog.pg_roles r WHERE rolname=current_user`;
      if (!identity?.valid) throw Error('Staging identity mismatch');
      const rows = await tx<{ version: number; checksum: string }[]>`
        SELECT version,checksum FROM leash_migrations ORDER BY version LIMIT ${ledger.length + 1}`;
      if (!isCompatibleLedger(rows, ledger)) throw Error('Staging ledger mismatch');
      await checkStagingPrivileges(tx, service);
    });
  } finally {
    await sql.end({ timeout: 2 });
  }
}
