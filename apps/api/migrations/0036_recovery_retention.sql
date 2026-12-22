-- Disabled identities remain reserved. Only unsuccessful recovery claims
-- are disposable. Maintenance requires DELETE separately from this guard.
CREATE FUNCTION guard_recovery_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' AND OLD.outcome='suspended'
    AND OLD.created_at<=now()-interval '720 hours'
    AND current_setting('onleash.recovery_retention',true)=OLD.account_id::text
  THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Protected recovery event' USING ERRCODE='23514';
END $$;
DROP TRIGGER immutable_recovery_event ON platform_recovery_events;
CREATE TRIGGER immutable_recovery_event BEFORE UPDATE OR DELETE ON platform_recovery_events
  FOR EACH ROW EXECUTE FUNCTION guard_recovery_event();
CREATE INDEX recovery_claim_expiry ON platform_recovery_events(account_id,created_at,id)
  WHERE outcome='suspended';
