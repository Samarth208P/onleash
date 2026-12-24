-- Retain the request ID and input digest for replay checks after content expiry.
ALTER TABLE agent_requests ALTER COLUMN input DROP NOT NULL;
CREATE INDEX request_content_expiry ON agent_requests(organization_id,deadline,id)
  WHERE input IS NOT NULL;

CREATE FUNCTION guard_request_expiry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.input IS NOT NULL THEN RETURN NEW; END IF;
  ELSIF OLD.input IS NOT NULL THEN
    IF NEW.input IS NOT NULL THEN RETURN NEW; END IF;
    IF has_table_privilege(current_user,TG_RELID,'DELETE')
      AND greatest(OLD.deadline,OLD.setup_expires_at)<=now()-interval '336 hours'
      AND OLD.state<>'provisioning'
      AND (to_jsonb(OLD)-'input')=(to_jsonb(NEW)-'input')
    THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Invalid request expiry transition' USING ERRCODE='23514';
END $$;
CREATE TRIGGER protect_expired_request BEFORE INSERT OR UPDATE ON agent_requests
  FOR EACH ROW EXECUTE FUNCTION guard_request_expiry();
