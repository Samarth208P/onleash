-- Run after the checksummed application migration, as postgres, never the runtime role.
BEGIN;
REVOKE ALL ON ALL TABLES IN SCHEMA leash FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA leash FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA leash FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA leash FROM leash_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA leash FROM leash_app;
GRANT INSERT ON leash.platform_github_bindings TO leash_app;
GRANT SELECT, UPDATE ON leash.platform_action_cursor TO leash_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON leash.platform_custom_roles TO leash_app;
GRANT SELECT,INSERT,UPDATE ON leash.websites, leash.site_briefs, leash.site_participants, leash.site_tasks, leash.site_proposals, leash.site_checks TO leash_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON leash.site_oauth, leash.website_setup_drafts TO leash_app;
GRANT SELECT,INSERT ON leash.site_receipts, leash.site_calls, leash.site_personal_connections, leash.site_task_tokens, leash.site_revisions TO leash_app;
GRANT UPDATE (feedback,reviewer,decision) ON leash.site_revisions TO leash_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON leash.platform_notifications TO leash_app;
GRANT SELECT (provider,marker,reviewed_at) ON leash.platform_registration_reviews TO leash_app;
GRANT SELECT ON leash.platform_provider_suspensions, leash.platform_research_evidence, leash.platform_workspace_controls, leash.platform_dispatch_events, leash.leash_migrations, leash.platform_organization_owners, leash.platform_github_bindings TO leash_app;
GRANT UPDATE (revoked_at) ON leash.platform_github_bindings TO leash_app;
GRANT SELECT, INSERT ON leash.platform_execution_usage, leash.platform_recovery_events, leash.platform_action_reviews, leash.platform_github_deliveries, leash.platform_transfers, leash.platform_removed_members, leash.platform_team_history, leash.platform_agent_audit, leash.platform_decisions, leash.platform_action_transitions, leash.platform_action_receipts TO leash_app;
GRANT SELECT, INSERT, UPDATE ON leash.platform_github_budgets, leash.platform_invitations, leash.agent_requests, leash.agents, leash.chain_transactions, leash.challenges, leash.check_outcomes, leash.check_runs, leash.consent_records, leash.github_install_nonces, leash.github_installations, leash.organizations, leash.outbox, leash.participant_checks, leash.platform_accounts, leash.platform_action_attempts, leash.platform_actions, leash.platform_agent_keys, leash.platform_agent_operations, leash.platform_agents, leash.platform_github_setup, leash.platform_challenges, leash.platform_codes, leash.platform_connect_sessions, leash.platform_connections, leash.platform_events, leash.platform_identities, leash.platform_jobs, leash.platform_memberships, leash.platform_passkeys, leash.platform_sessions, leash.platform_tokens, leash.rate_buckets, leash.steps TO leash_app;
GRANT DELETE ON leash.platform_github_budgets, leash.challenges, leash.platform_transfers, leash.platform_removed_members, leash.platform_memberships, leash.platform_github_setup, leash.platform_challenges, leash.platform_codes, leash.platform_connect_sessions, leash.platform_passkeys, leash.platform_sessions, leash.platform_tokens, leash.rate_buckets TO leash_app;
GRANT USAGE ON SEQUENCE leash.platform_action_transitions_id_seq, leash.platform_agent_audit_id_seq TO leash_app;
DO $$
DECLARE
  relation record;
BEGIN
  -- Check the actual relation OID even if PostgreSQL evaluates privileges before schema filtering.
  FOR relation IN
    SELECT c.relname AS tablename FROM pg_catalog.pg_class AS c
    WHERE c.relnamespace = 'leash'::regnamespace AND c.relkind IN ('r','p')
      AND (has_table_privilege('leash_app', c.oid, 'SELECT')
        OR (c.relname='platform_registration_reviews' AND has_any_column_privilege('leash_app', c.oid, 'SELECT')))
  LOOP
    EXECUTE format('ALTER TABLE leash.%I ENABLE ROW LEVEL SECURITY', relation.tablename);
    EXECUTE format('DROP POLICY IF EXISTS leash_backend_access ON leash.%I', relation.tablename);
    EXECUTE format('CREATE POLICY leash_backend_access ON leash.%I FOR ALL TO leash_app USING (true) WITH CHECK (true)', relation.tablename);
  END LOOP;
END
$$;
COMMIT;
