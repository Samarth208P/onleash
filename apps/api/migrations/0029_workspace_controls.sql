-- Operator-only ledger. This is independent of archival, membership and the dispatch stop.
CREATE TABLE platform_workspace_controls (
  sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  suspended boolean NOT NULL,
  reason text NOT NULL CHECK (reason IN ('abuse','capacity','security','maintenance','cleared')),
  case_ref text NOT NULL CHECK (case_ref ~ '^CASE-[1-9][0-9]{0,11}$'),
  reviewed_id uuid UNIQUE REFERENCES platform_workspace_controls(id),
  actor text NOT NULL DEFAULT session_user,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (suspended = (reviewed_id IS NULL) AND suspended = (reason <> 'cleared'))
);
CREATE INDEX workspace_controls_latest ON platform_workspace_controls(organization_id,sequence DESC);
CREATE TRIGGER immutable_workspace_controls BEFORE UPDATE OR DELETE ON platform_workspace_controls
  FOR EACH ROW EXECUTE FUNCTION reject_scope_change();

CREATE FUNCTION workspace_suspended(workspace uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT coalesce((SELECT suspended FROM platform_workspace_controls
   WHERE organization_id=workspace ORDER BY sequence DESC LIMIT 1),false)
$$;

-- Only guard new work. Existing reads, cancellation, denial, removal and revocation remain available.
CREATE FUNCTION require_active_workspace() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  workspace uuid;
BEGIN
  IF TG_TABLE_NAME IN ('platform_connections','platform_connect_sessions') THEN
    SELECT organization_id INTO workspace FROM platform_events WHERE id=NEW.event_id;
  ELSIF TG_TABLE_NAME IN ('platform_tokens','platform_codes','platform_decisions') THEN
    IF TG_TABLE_NAME='platform_decisions' THEN
      IF NOT NEW.allowed THEN RETURN NEW; END IF;
    END IF;
    SELECT e.organization_id INTO workspace FROM platform_connections c
      JOIN platform_events e ON e.id=c.event_id WHERE c.id=NEW.connection_id;
  ELSIF TG_TABLE_NAME='check_runs' THEN
    SELECT organization_id INTO workspace FROM agent_requests WHERE id=NEW.request_id;
  ELSE
    workspace := NEW.organization_id;
  END IF;
  IF workspace IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('workspace-status:' || workspace::text,0));
    IF workspace_suspended(workspace) THEN
      RAISE EXCEPTION 'Workspace suspended' USING ERRCODE='PWS01';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'agent_requests','check_runs','platform_events','platform_connections','platform_connect_sessions',
    'platform_tokens','platform_codes','platform_decisions','platform_actions','platform_jobs',
    'platform_github_setup','platform_github_bindings','platform_invitations','platform_memberships','platform_transfers'
  ] LOOP
    EXECUTE format('CREATE TRIGGER workspace_admission BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION require_active_workspace()',target);
  END LOOP;
END $$;
CREATE TRIGGER workspace_approval BEFORE UPDATE OF state ON platform_actions
  FOR EACH ROW WHEN (OLD.state='pending' AND NEW.state='approved') EXECUTE FUNCTION require_active_workspace();
