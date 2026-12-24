-- The migration transaction holds the table lock throughout the backfill.
-- Keep legacy values until the workspace has been cleared for maintenance.
DROP TRIGGER protect_expired_request ON agent_requests;
ALTER TABLE agent_requests ADD COLUMN key_digest text;
UPDATE agent_requests
  SET key_digest=encode(sha256(convert_to(organization_id::text || ':' || idempotency_key,'UTF8')),'hex');
ALTER TABLE agent_requests
  ALTER COLUMN key_digest SET NOT NULL,
  ADD UNIQUE (organization_id,key_digest),
  DROP CONSTRAINT agent_requests_organization_id_idempotency_key_key,
  ALTER COLUMN idempotency_key DROP NOT NULL;

CREATE OR REPLACE FUNCTION guard_request_expiry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.input IS NOT NULL AND NEW.idempotency_key IS NOT NULL THEN
      NEW.key_digest:=encode(sha256(convert_to(NEW.organization_id::text || ':' || NEW.idempotency_key,'UTF8')),'hex');
      NEW.idempotency_key:=NULL;
      RETURN NEW;
    END IF;
  ELSIF OLD.key_digest=NEW.key_digest AND OLD.input_hash=NEW.input_hash THEN
    IF OLD.input IS NOT NULL AND NEW.input IS NOT NULL
      AND OLD.idempotency_key IS NOT DISTINCT FROM NEW.idempotency_key
    THEN RETURN NEW; END IF;
    IF NEW.input IS NULL AND NEW.idempotency_key IS NULL
      AND (OLD.input IS NOT NULL OR OLD.idempotency_key IS NOT NULL)
      AND has_table_privilege(current_user,TG_RELID,'DELETE')
      AND greatest(OLD.deadline,OLD.setup_expires_at)<=now()-interval '336 hours'
      AND OLD.state<>'provisioning'
      AND (to_jsonb(OLD)-'input'-'idempotency_key')=(to_jsonb(NEW)-'input'-'idempotency_key')
    THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Invalid request expiry transition' USING ERRCODE='23514';
END $$;
CREATE TRIGGER protect_expired_request BEFORE INSERT OR UPDATE ON agent_requests
  FOR EACH ROW EXECUTE FUNCTION guard_request_expiry();

DROP INDEX request_content_expiry;
CREATE INDEX request_content_expiry ON agent_requests(organization_id,deadline,id)
  WHERE input IS NOT NULL OR idempotency_key IS NOT NULL;
