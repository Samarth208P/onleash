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
    await tx`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM onleash_runtime`;
    await tx`REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM onleash_runtime`;
    await tx`GRANT SELECT,INSERT,UPDATE,DELETE ON public.platform_custom_roles TO onleash_runtime`;
    await tx`GRANT SELECT,INSERT,UPDATE ON public.websites, public.site_briefs, public.site_participants, public.site_tasks, public.site_proposals, public.site_checks TO onleash_runtime`;
    await tx`GRANT SELECT,INSERT,UPDATE,DELETE ON public.site_oauth, public.website_setup_drafts TO onleash_runtime`;
    await tx`GRANT SELECT,INSERT ON public.site_receipts, public.site_calls, public.site_personal_connections, public.site_task_tokens, public.site_revisions TO onleash_runtime`;
    await tx`GRANT UPDATE (feedback,reviewer,decision) ON public.site_revisions TO onleash_runtime`;
    await tx`GRANT SELECT,INSERT,UPDATE,DELETE ON public.platform_notifications TO onleash_runtime`;
    await tx`GRANT INSERT ON public.platform_github_bindings TO onleash_runtime`;
    await tx`GRANT SELECT, UPDATE ON public.platform_action_cursor TO onleash_runtime`;
    await tx`GRANT SELECT (provider,marker,reviewed_at) ON public.platform_registration_reviews TO onleash_runtime`;
    await tx`GRANT SELECT ON public.platform_provider_suspensions, public.platform_research_evidence, public.platform_workspace_controls, public.platform_dispatch_events, public.leash_migrations, public.platform_organization_owners, public.platform_github_bindings TO onleash_runtime`;
    await tx`GRANT SELECT, INSERT ON public.platform_execution_usage, public.platform_recovery_events, public.platform_action_reviews, public.platform_github_deliveries, public.platform_transfers, public.platform_removed_members, public.platform_team_history, public.platform_agent_audit, public.platform_decisions, public.platform_action_transitions, public.platform_action_receipts TO onleash_runtime`;
    await tx`GRANT UPDATE (revoked_at) ON public.platform_github_bindings TO onleash_runtime`;
    await tx`GRANT SELECT, INSERT, UPDATE ON public.platform_github_budgets, public.platform_invitations, public.agent_requests, public.agents, public.chain_transactions, public.challenges, public.check_outcomes, public.check_runs, public.consent_records, public.github_install_nonces, public.github_installations, public.organizations, public.outbox, public.participant_checks, public.platform_accounts, public.platform_action_attempts, public.platform_actions, public.platform_agent_keys, public.platform_agent_operations, public.platform_agents, public.platform_github_setup, public.platform_challenges, public.platform_codes, public.platform_connect_sessions, public.platform_connections, public.platform_events, public.platform_identities, public.platform_jobs, public.platform_memberships, public.platform_passkeys, public.platform_sessions, public.platform_tokens, public.rate_buckets, public.steps TO onleash_runtime`;
    await tx`GRANT DELETE ON public.platform_github_budgets, public.challenges, public.platform_transfers, public.platform_removed_members, public.platform_memberships, public.platform_github_setup, public.platform_challenges, public.platform_codes, public.platform_connect_sessions, public.platform_passkeys, public.platform_sessions, public.platform_tokens, public.rate_buckets TO onleash_runtime`;
    await tx`GRANT USAGE ON SEQUENCE public.platform_action_transitions_id_seq, public.platform_agent_audit_id_seq TO onleash_runtime`;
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
