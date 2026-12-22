-- Keep reservations while an operation can still be retried or reconciled.
CREATE FUNCTION execution_resolved(workspace uuid, operation uuid, category text)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN category='research' THEN EXISTS (
    SELECT FROM platform_jobs
    WHERE organization_id=workspace AND id=operation AND finished_at IS NOT NULL
      AND state IN ('succeeded','failed','cancelled')
  ) ELSE EXISTS (
    SELECT FROM platform_actions
    WHERE organization_id=workspace AND id=operation
      AND (action='github:comment')=(category='comment')
      AND state IN ('verified','failed','cancelled','expired','rejected')
  ) END
$$;

-- Runtime roles have no DELETE grant. Even maintenance must explicitly select
-- one workspace inside its transaction and cannot remove unresolved charges.
CREATE FUNCTION guard_execution_usage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE'
    AND current_setting('onleash.usage_retention',true)=OLD.organization_id::text
    AND OLD.charged_at<=now()-interval '336 hours'
    AND execution_resolved(OLD.organization_id,OLD.operation_id,OLD.kind)
  THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Protected execution reservation' USING ERRCODE='23514';
END $$;
DROP TRIGGER immutable_execution_usage ON platform_execution_usage;
CREATE TRIGGER immutable_execution_usage BEFORE UPDATE OR DELETE ON platform_execution_usage
  FOR EACH ROW EXECUTE FUNCTION guard_execution_usage();
