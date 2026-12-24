-- A key may never be enrolled twice. Preserve the unique fingerprint even
-- when the raw key, its owner link and its timestamps are no longer needed.
ALTER TABLE platform_agent_keys ADD COLUMN fingerprint text;
UPDATE platform_agent_keys SET fingerprint=encode(sha256(convert_to(public_key,'UTF8')),'hex');
ALTER TABLE platform_agent_keys
  ALTER COLUMN fingerprint SET NOT NULL,
  ADD UNIQUE (fingerprint),
  ALTER COLUMN agent_id DROP NOT NULL,
  ALTER COLUMN public_key DROP NOT NULL,
  ALTER COLUMN valid_from DROP NOT NULL,
  ADD CONSTRAINT complete_key_version CHECK (
    (agent_id IS NOT NULL AND public_key IS NOT NULL AND valid_from IS NOT NULL)
    OR num_nonnulls(agent_id,public_key,valid_from,retired_at)=0
  );

CREATE FUNCTION guard_agent_key_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    NEW.fingerprint:=encode(sha256(convert_to(NEW.public_key,'UTF8')),'hex');
    RETURN NEW;
  END IF;
  IF OLD.retired_at IS NULL AND OLD.agent_id IS NOT NULL
    AND NEW.retired_at IS NOT NULL
    AND (to_jsonb(OLD)-'retired_at')=(to_jsonb(NEW)-'retired_at')
    AND EXISTS (SELECT FROM platform_agents WHERE id=OLD.agent_id AND public_key<>OLD.public_key)
  THEN RETURN NEW; END IF;
  IF OLD.retired_at<=now()-interval '720 hours'
    AND has_table_privilege(current_user,TG_RELID,'DELETE')
    AND (NEW.id,NEW.fingerprint)=(OLD.id,OLD.fingerprint)
    AND num_nonnulls(NEW.agent_id,NEW.public_key,NEW.valid_from,NEW.retired_at)=0
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Key version cannot be changed' USING ERRCODE='23514';
END $$;

CREATE TRIGGER agent_key_version_guard BEFORE INSERT OR UPDATE ON platform_agent_keys
  FOR EACH ROW EXECUTE FUNCTION guard_agent_key_version();
CREATE TRIGGER retain_key_fingerprint BEFORE DELETE ON platform_agent_keys
  FOR EACH ROW EXECUTE FUNCTION reject_scope_change();
CREATE INDEX agent_key_retirement ON platform_agent_keys(agent_id,retired_at,id)
  WHERE retired_at IS NOT NULL;
