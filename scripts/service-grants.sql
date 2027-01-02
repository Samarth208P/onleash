-- Apply transactionally as migration owner to dedicated, non-inheriting roles.
-- These grants cover the split API and worker roles only. Chain adapters remain disabled.
-- Revoking schema privileges cannot remove ownership or SET ROLE authority.
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_catalog.pg_roles r
      WHERE r.rolname IN ('onleash_api', 'onleash_worker')
        AND NOT (r.rolsuper OR r.rolinherit OR r.rolcreatedb OR r.rolcreaterole
                 OR r.rolreplication OR r.rolbypassrls)
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE member = r.oid)
        AND NOT EXISTS (
          SELECT FROM pg_catalog.pg_shdepend
          WHERE refclassid = 'pg_catalog.pg_authid'::regclass
            AND refobjid = r.oid AND deptype = 'o'
        )) <> 2 THEN
    RAISE EXCEPTION 'Unsafe service role' USING ERRCODE = '42501';
  END IF;
END $$;

REVOKE ALL ON SCHEMA leash FROM PUBLIC, onleash_api, onleash_worker;
REVOKE ALL ON ALL TABLES IN SCHEMA leash FROM PUBLIC, onleash_api, onleash_worker;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA leash FROM PUBLIC, onleash_api, onleash_worker;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA leash FROM PUBLIC, onleash_api, onleash_worker;
GRANT USAGE ON SCHEMA leash TO onleash_api, onleash_worker;
GRANT EXECUTE ON FUNCTION leash.workspace_suspended(uuid) TO onleash_api, onleash_worker;
GRANT SELECT ON leash.leash_migrations, leash.platform_workspace_controls,
  leash.platform_dispatch_events, leash.platform_execution_usage, leash.platform_action_receipts,
  leash.platform_action_attempts, leash.platform_github_bindings, leash.platform_action_transitions,
  leash.platform_actions, leash.platform_jobs, leash.agent_requests, leash.check_runs,
  leash.platform_connections, leash.platform_decisions, leash.platform_tokens, leash.outbox,
  leash.agents, leash.check_outcomes, leash.steps, leash.participant_checks, leash.consent_records
  TO onleash_api, onleash_worker;
GRANT INSERT ON leash.platform_decisions, leash.platform_action_transitions TO onleash_api, onleash_worker;
GRANT USAGE ON SEQUENCE leash.platform_action_transitions_id_seq TO onleash_api, onleash_worker;

-- Web requests, delegated sessions and owner decisions.
GRANT SELECT, INSERT, UPDATE, DELETE ON leash.platform_custom_roles TO onleash_api;
GRANT SELECT,INSERT,UPDATE ON leash.websites, leash.site_briefs, leash.site_participants, leash.site_tasks, leash.site_proposals, leash.site_checks TO onleash_api;
GRANT SELECT,INSERT,UPDATE,DELETE ON leash.site_oauth, leash.website_setup_drafts TO onleash_api;
GRANT SELECT,INSERT ON leash.site_receipts, leash.site_calls, leash.site_personal_connections, leash.site_task_tokens, leash.site_revisions TO onleash_api;
GRANT UPDATE (feedback,reviewer,decision) ON leash.site_revisions TO onleash_api;
GRANT SELECT, INSERT, DELETE ON leash.platform_notifications TO onleash_api;
GRANT SELECT, UPDATE (delivery_id,expires_at,next_at,attempts)
  ON leash.platform_notifications TO onleash_worker;
GRANT SELECT (provider,marker,reviewed_at) ON leash.platform_registration_reviews TO onleash_api;
GRANT SELECT ON leash.platform_provider_suspensions, leash.platform_research_evidence, leash.platform_organization_owners TO onleash_api;
GRANT SELECT, INSERT ON leash.platform_recovery_events, leash.platform_action_reviews,
  leash.platform_github_deliveries, leash.platform_transfers, leash.platform_removed_members,
  leash.platform_team_history, leash.platform_agent_audit TO onleash_api;
GRANT INSERT, UPDATE (revoked_at) ON leash.platform_github_bindings TO onleash_api;
GRANT SELECT, INSERT, UPDATE ON leash.platform_invitations, leash.challenges,
  leash.github_install_nonces, leash.github_installations, leash.organizations,
  leash.platform_accounts, leash.platform_agent_keys, leash.platform_agent_operations,
  leash.platform_agents, leash.platform_github_setup, leash.platform_challenges, leash.platform_codes,
  leash.platform_connect_sessions, leash.platform_events, leash.platform_identities,
  leash.platform_memberships, leash.platform_passkeys, leash.platform_sessions, leash.rate_buckets TO onleash_api;
GRANT INSERT, UPDATE ON leash.agent_requests, leash.check_runs, leash.consent_records,
  leash.participant_checks, leash.platform_connections, leash.platform_jobs, leash.platform_tokens,
  leash.steps TO onleash_api;
GRANT INSERT, UPDATE (state) ON leash.platform_actions TO onleash_api;
GRANT UPDATE ON leash.outbox TO onleash_api;
GRANT DELETE ON leash.platform_codes, leash.platform_github_setup, leash.platform_challenges,
  leash.platform_transfers, leash.platform_removed_members, leash.platform_memberships,
  leash.platform_passkeys, leash.platform_sessions, leash.platform_tokens TO onleash_api;
GRANT USAGE ON SEQUENCE leash.platform_agent_audit_id_seq TO onleash_api;
GRANT EXECUTE ON FUNCTION leash.research_facts(text,jsonb,text) TO onleash_api;

-- Queue claims, reconciliation, provider budgets and evidence.
GRANT SELECT, UPDATE ON leash.platform_action_cursor TO onleash_worker;
GRANT INSERT ON leash.platform_action_receipts, leash.platform_execution_usage,
  leash.check_outcomes, leash.agents, leash.steps TO onleash_worker;
GRANT INSERT, UPDATE (retry_at) ON leash.platform_action_attempts TO onleash_worker;
GRANT UPDATE (state,lease_token,lease_until) ON leash.platform_actions TO onleash_worker;
GRANT UPDATE (state,attempts,lease_token,lease_until,available_at,result,error,updated_at)
  ON leash.platform_jobs TO onleash_worker;
GRANT UPDATE (used_calls) ON leash.platform_connections TO onleash_worker;
GRANT UPDATE (state) ON leash.agent_requests TO onleash_worker;
GRANT UPDATE (state,lease_token,lease_until,attempts,result,completed_at) ON leash.check_runs TO onleash_worker;
GRANT UPDATE (outcome) ON leash.participant_checks TO onleash_worker;
GRANT INSERT, UPDATE (state,lease_token,lease_until,attempts,next_attempt_at,last_status)
  ON leash.outbox TO onleash_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON leash.platform_github_budgets TO onleash_worker;

-- Row locks also require UPDATE privilege on at least one column.
GRANT SELECT (id,disabled), UPDATE (created_at) ON leash.organizations TO onleash_worker;
GRANT SELECT (id,managed,runtime_id,endpoint,public_key,disabled_at,paused_at), UPDATE (created_at)
  ON leash.platform_agents TO onleash_worker;
GRANT SELECT (id,organization_id,closed_at,expires_at), UPDATE (created_at) ON leash.platform_events TO onleash_worker;
GRANT UPDATE (created_at) ON leash.platform_github_bindings TO onleash_worker;
GRANT UPDATE (expires_at) ON leash.platform_tokens TO onleash_worker;

-- Bounded credential cleanup only reads expiry times and row identifiers.
GRANT SELECT (id,expires_at), UPDATE (created_at), DELETE ON leash.challenges TO onleash_worker;
GRANT SELECT (state_hash,expires_at), DELETE ON leash.platform_github_setup TO onleash_worker;
GRANT SELECT (id,expires_at), DELETE ON leash.platform_challenges, leash.platform_connect_sessions TO onleash_worker;
GRANT SELECT (token_hash,expires_at), DELETE ON leash.platform_sessions TO onleash_worker;
GRANT SELECT (code_hash,session_id,expires_at), DELETE ON leash.platform_codes TO onleash_worker;
GRANT SELECT (subject,window_start), UPDATE (count), DELETE ON leash.rate_buckets TO onleash_worker;
GRANT DELETE ON leash.platform_tokens TO onleash_worker;
GRANT SELECT (code_hash,expires_at),UPDATE (expires_at),DELETE ON leash.site_oauth TO onleash_worker;
GRANT UPDATE (expires_at) ON leash.platform_github_setup, leash.platform_challenges,
  leash.platform_connect_sessions, leash.platform_sessions, leash.platform_codes TO onleash_worker;

-- A lock-only grant must never permit a worker to alter a credential,
-- refresh a deadline, or rewrite the creation time used by reporting.
DO $$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['organizations', 'platform_agents', 'platform_events',
    'platform_github_bindings', 'platform_tokens', 'challenges', 'rate_buckets',
    'platform_github_setup', 'platform_challenges', 'platform_connect_sessions',
    'platform_sessions', 'platform_codes','site_oauth']
  LOOP
    EXECUTE format(
      'CREATE OR REPLACE TRIGGER worker_lock_only BEFORE UPDATE ON leash.%I
       FOR EACH STATEMENT WHEN (current_user = %L)
       EXECUTE FUNCTION leash.reject_scope_change()', target, 'onleash_worker');
  END LOOP;
END $$;
