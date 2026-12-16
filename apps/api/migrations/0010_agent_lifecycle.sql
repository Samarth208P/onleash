-- A stable owner-facing agent ID can reference a new runtime derivation slot.
ALTER TABLE platform_agents ADD COLUMN runtime_id uuid UNIQUE,
  ADD CONSTRAINT managed_runtime_id CHECK (runtime_id IS NULL OR managed);
CREATE TABLE platform_agent_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  agent_id uuid NOT NULL REFERENCES platform_agents(id),
  event text NOT NULL,
  connection_id uuid,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX agent_audit_history ON platform_agent_audit(agent_id,id DESC);
CREATE FUNCTION record_agent_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  event_name text;
BEGIN
  IF TG_TABLE_NAME='platform_connections' THEN
    IF TG_OP='INSERT' THEN event_name:='connection_granted';
    ELSIF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN event_name:='connection_revoked';
    ELSE RETURN NEW;
    END IF;
    INSERT INTO platform_agent_audit(agent_id,event,connection_id) VALUES(NEW.agent_id,event_name,NEW.id);
  ELSE
    IF TG_OP='INSERT' THEN event_name:='registered';
    ELSIF OLD.public_key IS DISTINCT FROM NEW.public_key THEN event_name:='key_rotated';
    ELSIF OLD.disabled_at IS DISTINCT FROM NEW.disabled_at THEN
      event_name:=CASE WHEN NEW.disabled_at IS NULL THEN 'enabled' ELSE 'disabled' END;
    ELSIF OLD.paused_at IS DISTINCT FROM NEW.paused_at THEN
      event_name:=CASE WHEN NEW.paused_at IS NULL THEN 'resumed' ELSE 'paused' END;
    ELSE RETURN NEW;
    END IF;
    INSERT INTO platform_agent_audit(agent_id,event) VALUES(NEW.id,event_name);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER agent_audit AFTER INSERT OR UPDATE OF public_key,disabled_at,paused_at
  ON platform_agents FOR EACH ROW EXECUTE FUNCTION record_agent_event();
CREATE TRIGGER connection_audit AFTER INSERT OR UPDATE OF revoked_at
  ON platform_connections FOR EACH ROW EXECUTE FUNCTION record_agent_event();
