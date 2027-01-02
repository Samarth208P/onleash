import { validateBatch } from './retention-options.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import postgres, { type TransactionSql } from 'postgres';
import type {
  AgentRecord,
  CheckMap,
  CheckName,
  CheckOutcome,
  CreateRequest,
  RequestState,
  RequestView,
  SignedEnvelope,
} from '@leash/shared';
import { checkNames, isSuccessfulCheck } from '@leash/shared';
import { ApiError } from './errors.js';

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const jsonValue = (value: unknown) => JSON.parse(JSON.stringify(value));
export interface RequestRow {
  id: string;
  organization_id: string;
  input: CreateRequest;
  state: RequestState;
  input_hash: string;
  setup_expires_at: Date;
  deadline: Date;
  created_at: Date;
  latest_run_id: string | null;
}
export interface RunRow {
  id: string;
  request_id: string;
  checks: CheckName[];
  state: string;
  lease_token: string;
  attempts: number;
  input_hash: string;
  result: SignedEnvelope | null;
}

// Netlify bundles code into the function but preserves included files at the project root.
function asset(path: string) {
  const local = new URL('../' + path, import.meta.url);
  return existsSync(local) ? local : 'apps/api/' + path;
}

export function connectDatabase(url: string, schema = 'public') {
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error('Invalid database schema');
  const endpoint = new URL(url);
  const host = endpoint.hostname.toLowerCase().replace(/\.$/, '');
  const supabase = /\.(supabase\.co|pooler\.supabase\.com)$/.test(host);
  const neon = host.endsWith('.neon.tech');
  if (neon && host.split('.')[0]?.endsWith('-pooler'))
    throw new Error('Use a direct Neon endpoint for session-based workers and migrations');
  if (supabase && endpoint.port === '6543')
    throw new Error('Leash workers require Supabase session pooling on port 5432');
  return postgres(url, {
    max: supabase || neon ? 5 : 10,
    ...(supabase || neon
      ? {
          ssl: {
            rejectUnauthorized: true,
            ...(supabase ? { ca: readFileSync(asset('certs/prod-ca-2021.crt'), 'utf8') } : {}),
          },
        }
      : {}),
    connect_timeout: 5,
    idle_timeout: 20,
    connection: {
      search_path: schema,
      // Neon forwards the PostgreSQL options string to the compute node.
      ...(neon ? { options: '-c search_path=' + schema } : {}),
      application_name: 'leash-api',
    },
    onnotice: () => {},
  });
}
export type Database = ReturnType<typeof connectDatabase>;
/** Ordered, append-only. Never edit or renumber a migration after deployment. */
const migrationFiles = [
  '0001_onboarding.sql',
  '0002_participant_services.sql',
  '0003_agent_platform.sql',
  '0004_connected_workflows.sql',
  '0005_accounts.sql',
  '0006_agents.sql',
  '0007_actions.sql',
  '0008_passkeys.sql',
  '0009_action_retries.sql',
  '0010_agent_lifecycle.sql',
  '0011_decision_history.sql',
  '0012_workspace_memberships.sql',
  '0013_workspace_teams.sql',
  '0014_workspace_revocations.sql',
  '0015_workspace_transfers.sql',
  '0016_tenant_boundaries.sql',
  '0017_github_bindings.sql',
  '0018_github_setup.sql',
  '0019_action_scheduling.sql',
  '0020_device_sessions.sql',
  '0021_github_consent.sql',
  '0022_github_budgets.sql',
  '0023_github_deliveries.sql',
  '0024_dispatch_controls.sql',
  '0025_action_reviews.sql',
  '0026_webhook_recovery.sql',
  '0027_account_recovery.sql',
  '0028_execution_usage.sql',
  '0029_workspace_controls.sql',
  '0030_research_evidence.sql',
  '0031_delivery_completion.sql',
  '0032_expired_proofs.sql',
  '0033_account_deletion.sql',
  '0034_budget_expiry.sql',
  '0035_usage_retention.sql',
  '0036_recovery_retention.sql',
  '0037_provider_suspension.sql',
  '0038_review_retention.sql',
  '0039_retired_keys.sql',
  '0040_request_content.sql',
  '0041_control_history.sql',
  '0042_request_keys.sql',
  '0043_registration_reviews.sql',
  '0044_notifications.sql',
  '0045_custom_roles.sql',
  '0046_installation_slots.sql',
  '0047_websites.sql',
] as const;
interface BundledMigration {
  version: number;
  migration: string;
  checksum: string;
}
// src and dist are both siblings of the shipped migrations directory.
let bundled: BundledMigration[] | undefined;
export function bundledMigrations(): BundledMigration[] {
  bundled ??= migrationFiles.map((file, index) => {
    const migration = readFileSync(asset(`migrations/${file}`), 'utf8');
    return {
      version: index + 1,
      migration,
      checksum: sha256(migration.replace(/\r\n/g, '\n')),
    };
  });
  return bundled;
}

/** The ledger must list exactly the migrations shipped with this build, in order, unchanged. */
export function isCompatibleLedger(
  rows: readonly { version: number; checksum: string }[],
  expected: readonly { version: number; checksum: string }[] = bundledMigrations(),
): boolean {
  return (
    rows.length === expected.length &&
    expected.every(
      (migration, index) =>
        rows[index]?.version === migration.version && rows[index].checksum === migration.checksum,
    )
  );
}

export async function assertMigrationReady(sql: Database, signal: AbortSignal) {
  const limit = bundledMigrations().length + 1;
  const rows = await sql
    .begin('read only', async (tx) => {
      signal.throwIfAborted();
      // Limit the server-side wait even when the driver's cancellation is delayed.
      await tx`SET LOCAL statement_timeout = '4s'`;
      signal.throwIfAborted();
      const [active] = await tx`SELECT current_schema() AS name`.signal(signal);
      if (active?.name !== sql.options.connection.search_path)
        throw Error('Unexpected database schema');
      return tx<
        { version: number; checksum: string }[]
      >`SELECT version, checksum FROM leash_migrations ORDER BY version LIMIT ${limit}`.signal(
        signal,
      );
    })
    .signal(signal);
  if (!isCompatibleLedger(rows)) throw new Error('Incompatible migration ledger');
}

export async function migrate(sql: Database) {
  await sql.begin(async (tx) => {
    const [active] = await tx`SELECT current_schema() AS name`;
    if (active?.name !== sql.options.connection.search_path)
      throw Error('Unexpected database schema');
    await tx`SELECT pg_advisory_xact_lock(707184001)`;
    await tx`CREATE TABLE IF NOT EXISTS leash_migrations (version integer PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`;
    const applied = await tx<
      { version: number; checksum: string }[]
    >`SELECT version, checksum FROM leash_migrations ORDER BY version`;
    const migrations = bundledMigrations();
    if (applied.length > migrations.length)
      throw new Error('Database has migrations this build does not ship');
    for (const { version, migration, checksum } of migrations) {
      const prior = applied[version - 1];
      if (prior) {
        if (prior.version !== version || prior.checksum !== checksum)
          throw new Error('Applied migration checksum mismatch');
        continue;
      }
      await tx.unsafe(migration);
      await tx`INSERT INTO leash_migrations(version, checksum) VALUES (${version}, ${checksum})`;
    }
  });
}
export async function createOrganization(sql: Database, name: string) {
  if (!name.trim() || name.length > 200)
    throw new Error('Organization name must be 1-200 characters');
  const apiKey = `leash_${randomBytes(32).toString('base64url')}`;
  const id = randomUUID();
  await sql`INSERT INTO organizations(id, name, api_key_hash) VALUES (${id}, ${name.trim()}, ${sha256(apiKey)})`;
  return { organization_id: id, api_key: apiKey };
}
export async function rateLimit(sql: Database | TransactionSql, subject: string, limit: number) {
  const [bucket] = await sql`
    INSERT INTO rate_buckets(subject, window_start, count) VALUES (${subject}, date_trunc('minute', now()), 1)
    ON CONFLICT(subject) DO UPDATE SET
      count = CASE WHEN rate_buckets.window_start = date_trunc('minute', now()) THEN rate_buckets.count + 1 ELSE 1 END,
      window_start = date_trunc('minute', now()) RETURNING count`;
  if (Number(bucket?.count) > limit)
    throw new ApiError(429, 'rate_limited', 'Rate limit exceeded; retry after one minute');
}
/**
 * Expired one-time participant and platform credentials and finished rate windows are not evidence. Delete them
 * in bounded batches so unauthenticated challenge requests cannot grow storage without limit.
 * Connections, decisions and events are history and are never pruned here.
 */
export async function pruneExpired(sql: Database | TransactionSql, batch = 1000) {
  validateBatch(batch, 1000);
  const grace = sql`now() - interval '1 hour'`;
  const counts = [
    await sql`DELETE FROM site_oauth WHERE code_hash IN (
      SELECT code_hash FROM site_oauth WHERE expires_at < ${grace} ORDER BY expires_at,code_hash LIMIT ${batch} FOR UPDATE SKIP LOCKED
    )`,
    await sql`UPDATE platform_notifications SET delivery_id=NULL,expires_at=NULL,next_at=NULL,attempts=0
      WHERE (organization_id,topic) IN (
        SELECT organization_id,topic FROM platform_notifications WHERE expires_at<=now()
        ORDER BY expires_at LIMIT ${batch} FOR UPDATE SKIP LOCKED
      )`,
    await sql`DELETE FROM challenges WHERE id IN (SELECT id FROM challenges WHERE expires_at < ${grace} ORDER BY expires_at,id LIMIT ${batch} FOR UPDATE SKIP LOCKED)`,
    await sql`DELETE FROM platform_github_setup WHERE state_hash IN (
      SELECT state_hash FROM platform_github_setup WHERE expires_at < ${grace}
      ORDER BY expires_at, state_hash LIMIT ${batch} FOR UPDATE SKIP LOCKED
    )`,
    await sql`DELETE FROM platform_challenges WHERE id IN (
      SELECT id FROM platform_challenges WHERE expires_at < ${grace}
      ORDER BY expires_at, id LIMIT ${batch} FOR UPDATE SKIP LOCKED
    )`,
    await sql`DELETE FROM platform_sessions WHERE token_hash IN (
      SELECT token_hash FROM platform_sessions WHERE expires_at < ${grace}
      ORDER BY expires_at, token_hash LIMIT ${batch} FOR UPDATE SKIP LOCKED
    )`,
    await sql`DELETE FROM platform_tokens WHERE token_hash IN (
      SELECT token_hash FROM platform_tokens WHERE expires_at < ${grace}
      ORDER BY expires_at, token_hash LIMIT ${batch} FOR UPDATE SKIP LOCKED
    )`,
    await sql`DELETE FROM platform_codes WHERE code_hash IN (
      SELECT code_hash FROM platform_codes WHERE expires_at < ${grace}
      ORDER BY expires_at, code_hash LIMIT ${batch} FOR UPDATE SKIP LOCKED
    )`,
    // A session row stays while its code row exists (foreign key); codes go first.
    await sql`DELETE FROM platform_connect_sessions WHERE id IN (
      SELECT s.id FROM platform_connect_sessions s
      WHERE s.expires_at < ${grace}
        AND NOT EXISTS (SELECT 1 FROM platform_codes c WHERE c.session_id = s.id)
      ORDER BY s.expires_at, s.id LIMIT ${batch} FOR UPDATE OF s SKIP LOCKED
    )`,
    // A provider cooldown can outlive its original request window.
    await sql`DELETE FROM platform_github_budgets WHERE installation_id IN (
      SELECT installation_id FROM platform_github_budgets
      WHERE window_start <= now() - interval '336 hours'
        AND (blocked_until IS NULL OR blocked_until <= now())
      ORDER BY window_start, installation_id LIMIT ${batch} FOR UPDATE SKIP LOCKED
    )`,
    await sql`DELETE FROM rate_buckets WHERE subject IN (SELECT subject FROM rate_buckets WHERE window_start < date_trunc('minute', now()) - interval '1 minute' ORDER BY window_start,subject LIMIT ${batch} FOR UPDATE SKIP LOCKED)`,
  ].map((result) => result.count);
  return counts.reduce((sum, count) => sum + count, 0);
}
/** Run a task at most once per interval from a fast polling loop. */
export function throttled(intervalMs: number, task: () => Promise<unknown>) {
  let next = 0;
  return async () => {
    if (Date.now() < next) return;
    next = Date.now() + intervalMs;
    await task();
  };
}
export async function requestView(
  sql: Database,
  row: Pick<RequestRow, 'id' | 'organization_id'>,
): Promise<RequestView> {
  return sql.begin('isolation level repeatable read read only', async (tx) => {
    const [current] = await tx<
      RequestRow[]
    >`SELECT * FROM agent_requests WHERE id = ${row.id} AND organization_id = ${row.organization_id} AND input IS NOT NULL`;
    if (!current) throw new ApiError(404, 'not_found', 'Request not found');
    return readView(tx, current);
  });
}
async function readView(sql: TransactionSql, row: RequestRow): Promise<RequestView> {
  const checks = Object.fromEntries(
    checkNames.map((name) => [
      name,
      {
        result: row.input.checks.includes(name) ? 'pending' : 'not_requested',
        observed_at: row.created_at.toISOString(),
      },
    ]),
  ) as CheckMap;
  // Carry forward only completed observations, then overlay the active run's pending checks.
  const observations = await sql<{ name: CheckName; outcome: CheckOutcome }[]>`
    SELECT DISTINCT ON(o.name) o.name, o.outcome FROM check_outcomes o
    JOIN check_runs r ON r.id = o.run_id WHERE r.request_id = ${row.id}
    ORDER BY o.name, r.created_at DESC, r.id DESC`;
  for (const observation of observations) checks[observation.name] = observation.outcome;
  if (row.latest_run_id) {
    const [run] = await sql<
      { checks: CheckName[]; state: string; created_at: Date }[]
    >`SELECT checks, state, created_at FROM check_runs WHERE id = ${row.latest_run_id} AND request_id=${row.id}`;
    if (run && ['queued', 'running'].includes(run.state)) {
      const finished = await sql<
        { name: CheckName }[]
      >`SELECT name FROM check_outcomes WHERE run_id = ${row.latest_run_id}`;
      for (const name of run.checks)
        if (!finished.some((item) => item.name === name))
          checks[name] = { result: 'pending', observed_at: run.created_at.toISOString() };
    }
  }
  const participant = await sql<
    { name: CheckName; outcome: CheckOutcome }[]
  >`SELECT name, outcome FROM participant_checks WHERE request_id = ${row.id}`;
  for (const item of participant)
    if (row.input.checks.includes(item.name) && !row.latest_run_id)
      checks[item.name] = item.outcome;
  const [agent] = await sql<
    { record: AgentRecord }[]
  >`SELECT record FROM agents WHERE request_id = ${row.id}`;
  return {
    request_id: row.id,
    organization_id: row.organization_id,
    reference: row.input.reference,
    state: row.state,
    requested_checks: row.input.checks,
    created_at: row.created_at.toISOString(),
    deadline: row.deadline.toISOString(),
    agent: agent?.record ?? null,
    checks,
    latest_run_id: row.latest_run_id,
    failed_steps:
      row.state === 'action_required'
        ? [
            ...(!agent ? ['provision_agent'] : []),
            ...row.input.checks.filter(
              (name) =>
                !isSuccessfulCheck(name, checks[name]) ||
                (checks[name].expires_at && Date.parse(checks[name].expires_at!) <= Date.now()),
            ),
          ]
        : [],
  };
}
