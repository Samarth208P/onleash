ALTER TABLE platform_challenges DROP CONSTRAINT platform_challenges_purpose_check;
ALTER TABLE platform_challenges ADD CONSTRAINT platform_challenges_purpose_check CHECK (purpose IN ('login','agent','github','wallet_link','rotate'));
ALTER TABLE platform_agents ADD COLUMN paused_at timestamptz;
ALTER TABLE platform_jobs ADD COLUMN started_at timestamptz, ADD COLUMN finished_at timestamptz;
CREATE FUNCTION track_platform_job() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.state='running' THEN NEW.started_at=coalesce(OLD.started_at,clock_timestamp()); END IF;
 IF NEW.state IN ('failed','succeeded','cancelled') THEN NEW.finished_at=clock_timestamp(); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER platform_job_times BEFORE UPDATE OF state ON platform_jobs FOR EACH ROW EXECUTE FUNCTION track_platform_job();
CREATE TABLE platform_agent_keys (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 agent_id uuid NOT NULL REFERENCES platform_agents(id),
 public_key text UNIQUE NOT NULL,
 valid_from timestamptz NOT NULL DEFAULT now(),
 retired_at timestamptz
);
CREATE UNIQUE INDEX platform_current_key ON platform_agent_keys(agent_id) WHERE retired_at IS NULL;
INSERT INTO platform_agent_keys(agent_id,public_key,valid_from) SELECT id,public_key,created_at FROM platform_agents;
CREATE FUNCTION track_platform_key() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' OR OLD.public_key IS DISTINCT FROM NEW.public_key THEN
 UPDATE platform_agent_keys SET retired_at=now() WHERE agent_id=NEW.id AND retired_at IS NULL;
 INSERT INTO platform_agent_keys(agent_id,public_key) VALUES(NEW.id,NEW.public_key);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER platform_key_versions AFTER INSERT OR UPDATE OF public_key ON platform_agents FOR EACH ROW EXECUTE FUNCTION track_platform_key();
