-- Run after the checksummed application migration, as postgres, never the runtime role.
BEGIN;
REVOKE ALL ON ALL TABLES IN SCHEMA leash FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA leash FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA leash FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA leash TO leash_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA leash TO leash_app;
REVOKE INSERT, UPDATE, DELETE ON leash.leash_migrations FROM leash_app;
REVOKE UPDATE, DELETE ON leash.platform_agent_audit, leash.platform_decisions,
  leash.platform_action_transitions, leash.platform_action_receipts FROM leash_app;
REVOKE DELETE ON leash.platform_actions, leash.platform_action_attempts,
  leash.platform_agent_keys, leash.platform_connections FROM leash_app;
DO $$
DECLARE
  relation record;
BEGIN
  FOR relation IN SELECT tablename FROM pg_tables WHERE schemaname = 'leash' LOOP
    EXECUTE format('ALTER TABLE leash.%I ENABLE ROW LEVEL SECURITY', relation.tablename);
    EXECUTE format('DROP POLICY IF EXISTS leash_backend_access ON leash.%I', relation.tablename);
    EXECUTE format('CREATE POLICY leash_backend_access ON leash.%I FOR ALL TO leash_app USING (true) WITH CHECK (true)', relation.tablename);
  END LOOP;
END
$$;
COMMIT;
