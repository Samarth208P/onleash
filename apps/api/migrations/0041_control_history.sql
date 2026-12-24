-- Keep the blocked method until the restriction itself can be released.
-- A successful recovery must still supply a distinct proof at insertion.
ALTER TABLE platform_recovery_events DROP CONSTRAINT platform_recovery_events_check,
  ADD CONSTRAINT independent_recovery_proof CHECK (outcome='suspended' OR proof<>lost);
CREATE TRIGGER recovery_requires_proof BEFORE INSERT ON platform_recovery_events
  FOR EACH ROW WHEN (NEW.outcome='disabled' AND NEW.proof IS NULL)
  EXECUTE FUNCTION reject_scope_change();

CREATE OR REPLACE FUNCTION guard_recovery_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.created_at<=now()-interval '720 hours'
    AND current_setting('onleash.recovery_retention',true)=OLD.account_id::text
    AND has_table_privilege(current_user,TG_RELID,'DELETE')
  THEN
    IF TG_OP='DELETE' AND OLD.outcome='suspended' THEN RETURN OLD; END IF;
    IF TG_OP='UPDATE' AND OLD.outcome='disabled'
      AND OLD.proof IS NOT NULL AND NEW.proof IS NULL
      AND (to_jsonb(OLD)-'proof')=(to_jsonb(NEW)-'proof')
    THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Protected recovery event' USING ERRCODE='23514';
END $$;

-- The self-reference protects a suspension, but deleting its clearance
-- alone could reactivate it. Validate both sides of every removed pair.
CREATE FUNCTION validate_workspace_expiry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT FROM removed e WHERE e.created_at>now()-interval '720 hours'
      OR current_setting('onleash.control_retention',true) IS DISTINCT FROM e.organization_id::text
      OR (e.suspended AND NOT EXISTS (
        SELECT FROM removed r WHERE r.reviewed_id=e.id AND r.organization_id=e.organization_id AND r.sequence>e.sequence))
      OR (NOT e.suspended AND NOT EXISTS (
        SELECT FROM removed s WHERE s.id=e.reviewed_id AND s.organization_id=e.organization_id AND s.suspended))
      OR NOT EXISTS (SELECT FROM platform_workspace_controls later
        WHERE later.organization_id=e.organization_id AND later.sequence>e.sequence)
  ) THEN
    RAISE EXCEPTION 'Protected workspace control history' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER immutable_workspace_controls ON platform_workspace_controls;
CREATE TRIGGER immutable_workspace_controls BEFORE UPDATE ON platform_workspace_controls
  FOR EACH ROW EXECUTE FUNCTION reject_scope_change();
CREATE TRIGGER control_expiry AFTER DELETE ON platform_workspace_controls
  REFERENCING OLD TABLE AS removed FOR EACH STATEMENT EXECUTE FUNCTION validate_workspace_expiry();
