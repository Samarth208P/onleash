import type { TransactionSql } from 'postgres';
import {
  assertMigrationReady,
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
  // Table-level checks prove required grants. Denials must also cover individual columns.
  const [row] = await tx`SELECT
    has_table_privilege('platform_sessions','INSERT') AS login,
    NOT EXISTS (
      SELECT FROM (VALUES
        ('platform_sessions'::regclass, ARRAY['token_hash','expires_at']),
        ('platform_connect_sessions'::regclass, ARRAY['id','expires_at']),
        ('platform_challenges'::regclass, ARRAY['id','expires_at']),
        ('platform_codes'::regclass, ARRAY['code_hash','session_id','expires_at']),
        ('site_oauth'::regclass, ARRAY['code_hash','expires_at']),
        ('platform_github_setup'::regclass, ARRAY['state_hash','expires_at']),
        -- Token validation in the worker requires full read access.
        ('platform_tokens'::regclass, NULL)
      ) AS credential(rel,readable)
      WHERE has_any_column_privilege(rel,'INSERT,REFERENCES')
        OR EXISTS (
          SELECT FROM pg_catalog.pg_attribute
          WHERE attrelid=rel AND attnum>0 AND NOT attisdropped AND (
            has_column_privilege(rel,attnum,'UPDATE') <> (attname='expires_at')
            OR has_column_privilege(rel,attnum,'SELECT') <>
              (readable IS NULL OR attname::text=ANY(readable))
          )
        )
        OR NOT has_table_privilege(rel,'DELETE')
        OR has_table_privilege(rel,'TRUNCATE,TRIGGER')
        OR NOT EXISTS (
          SELECT FROM pg_catalog.pg_trigger t
          WHERE t.tgrelid=rel AND t.tgname='worker_lock_only'
            AND t.tgenabled IN ('O','A') AND NOT t.tgisinternal
            AND t.tgfoid='reject_scope_change()'::regprocedure
        )
    ) AS cleanup_guarded,
    has_table_privilege('platform_action_receipts','INSERT') AS receipt,
    has_table_privilege('platform_execution_usage','INSERT') AS charge,
    has_table_privilege('platform_notifications','SELECT') AND
    CASE WHEN ${service} = 'api' THEN
      has_table_privilege('websites','INSERT') AND
      has_table_privilege('site_oauth','INSERT') AND
      has_table_privilege('site_receipts','INSERT') AND
      NOT has_any_column_privilege('platform_notifications','UPDATE') AND
      has_table_privilege('platform_notifications','INSERT') AND
      has_table_privilege('platform_notifications','DELETE') AND
      has_table_privilege('platform_custom_roles','SELECT') AND
      has_table_privilege('platform_custom_roles','INSERT') AND
      has_table_privilege('platform_custom_roles','UPDATE') AND
      has_table_privilege('platform_custom_roles','DELETE')
    ELSE
      NOT EXISTS (
        SELECT FROM unnest(ARRAY[
          'platform_custom_roles','platform_accounts','platform_identities',
          'websites','website_setup_drafts','site_briefs','site_participants','site_tasks',
          'site_proposals','site_revisions','site_receipts','site_calls','site_personal_connections','site_task_tokens','site_checks',
          'platform_passkeys','platform_provider_suspensions'
        ]::regclass[]) AS private_data(rel)
        WHERE has_any_column_privilege(rel,'SELECT,INSERT,UPDATE,REFERENCES')
          OR has_table_privilege(rel,'DELETE,TRUNCATE,TRIGGER')
      ) AND
      NOT has_column_privilege('organizations','api_key_hash','SELECT') AND
      NOT has_any_column_privilege('platform_notifications','INSERT') AND
      NOT has_table_privilege('platform_notifications','DELETE') AND
      NOT EXISTS (
        SELECT FROM pg_catalog.pg_attribute
        WHERE attrelid='platform_notifications'::regclass AND attnum>0 AND NOT attisdropped
          AND has_column_privilege(attrelid,attnum,'UPDATE') <>
            (attname IN ('delivery_id','expires_at','next_at','attempts'))
      )
    END AS workspace_permissions,
    has_column_privilege('platform_registration_reviews','provider','SELECT') AND
      has_column_privilege('platform_registration_reviews','marker','SELECT') AND
      has_column_privilege('platform_registration_reviews','reviewed_at','SELECT') AS review_lookup,
    has_any_column_privilege('platform_registration_reviews','SELECT') AS review_access,
    has_column_privilege('platform_registration_reviews','account_id','SELECT') OR
      has_column_privilege('platform_registration_reviews','recorded_by','SELECT') OR
      has_column_privilege('platform_registration_reviews','case_ref','SELECT') OR
      has_any_column_privilege('platform_registration_reviews','INSERT,UPDATE,REFERENCES') OR
      has_table_privilege('platform_registration_reviews','DELETE,TRUNCATE,TRIGGER') OR
      has_any_column_privilege('platform_provider_suspensions','INSERT,UPDATE') OR
      has_table_privilege('platform_provider_suspensions','DELETE,TRUNCATE') OR
      has_table_privilege('platform_custom_roles','TRUNCATE,TRIGGER') OR
      has_table_privilege('platform_notifications','TRUNCATE,TRIGGER') OR
      has_table_privilege('agent_requests','DELETE') OR
      has_any_column_privilege('leash_migrations','INSERT,UPDATE,REFERENCES') OR
      has_table_privilege('leash_migrations','DELETE,TRUNCATE,TRIGGER') OR
      EXISTS (
        SELECT FROM unnest(ARRAY[
          'platform_action_receipts','platform_execution_usage'
        ]::regclass[]) AS evidence(rel)
        WHERE has_any_column_privilege(rel,'UPDATE,REFERENCES')
          OR has_table_privilege(rel,'DELETE,TRUNCATE,TRIGGER')
          OR (${service} = 'api' AND has_any_column_privilege(rel,'INSERT'))
      ) OR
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
    row.workspace_permissions !== true ||
    (service === 'worker' && row.cleanup_guarded !== true) ||
    row.review_lookup !== (service === 'api') ||
    row.review_access !== (service === 'api') ||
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

// Use the live service pool so a successful probe on a separate login cannot
// substitute for the identity actually serving HTTP or claiming jobs.
export function serviceReadiness(
  sql: Database,
  config: {
    DATABASE_URL: string;
    DATABASE_SCHEMA: string;
    LEASH_EXTERNAL_WORKER?: string | undefined;
  },
  service: Service,
) {
  const endpoint = new URL(config.DATABASE_URL);
  const expected = process.env.ONLEASH_DATABASE_FINGERPRINT;
  const neon = endpoint.hostname.toLowerCase().replace(/\.$/, '').endsWith('.neon.tech');
  if (!neon && !expected) return (signal: AbortSignal) => assertMigrationReady(sql, signal);

  return async (signal: AbortSignal) => {
    if (
      !expected ||
      neonEndpointFingerprint(config.DATABASE_URL) !== expected ||
      config.DATABASE_SCHEMA !== 'leash' ||
      process.env.DATABASE_URL_UNPOOLED ||
      process.env.LEASH_MIGRATION_DATABASE_URL ||
      (config.LEASH_EXTERNAL_WORKER === 'true') !== (service === 'api')
    )
      throw Error('Service configuration mismatch');
    await verifyServiceDatabase(sql, service, signal);
  };
}

export async function verifyServiceDatabase(
  sql: Database,
  service: Service,
  signal = AbortSignal.timeout(10000),
) {
  const ledger = bundledMigrations();
  if (!ledger.length) throw Error('Missing service ledger');
  signal.throwIfAborted();
  await sql
    .begin('read only', async (tx) => {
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
    })
    .signal(signal);
  return ledger.length;
}
