ALTER TABLE platform_connections ADD COLUMN policy_version integer NOT NULL DEFAULT 1;
CREATE TABLE platform_actions (
 id uuid PRIMARY KEY,
 agent_id uuid NOT NULL REFERENCES platform_agents(id),
 organization_id uuid NOT NULL REFERENCES organizations(id),
 connection_id uuid NOT NULL REFERENCES platform_connections(id),
 token_hash text NOT NULL,
 installation text NOT NULL,
 policy_version integer NOT NULL,
 idempotency_key text NOT NULL,
 action text NOT NULL CHECK(action IN ('github:repo','github:issue','github:comment')),
 repo text NOT NULL,
 issue integer,
 body text,
 digest text NOT NULL,
 state text NOT NULL CHECK(state IN ('pending','approved','rejected','expired','cancelled','running','verified','unknown','manual_review','failed')),
 lease_token uuid,
 lease_until timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 UNIQUE(connection_id,idempotency_key)
);
CREATE INDEX platform_actions_queue ON platform_actions(created_at) WHERE state IN ('pending','approved','running','unknown');
CREATE INDEX platform_actions_agent ON platform_actions(agent_id,created_at);
CREATE TABLE platform_action_transitions (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 action_id uuid NOT NULL REFERENCES platform_actions(id),
 state text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE platform_action_attempts (
 id uuid PRIMARY KEY,
 action_id uuid NOT NULL REFERENCES platform_actions(id),
 kind text NOT NULL CHECK(kind IN ('dispatch','reconcile')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(action_id,kind)
);
CREATE TABLE platform_action_receipts (
 action_id uuid PRIMARY KEY REFERENCES platform_actions(id),
 receipt jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX action_transition_lookup ON platform_action_transitions(action_id,created_at);
CREATE FUNCTION record_action_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND
  (to_jsonb(OLD) - ARRAY['state','lease_token','lease_until']) IS DISTINCT FROM
  (to_jsonb(NEW) - ARRAY['state','lease_token','lease_until'])
 THEN RAISE EXCEPTION 'Immutable action proposal'; END IF;
 IF TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM NEW.state THEN
 INSERT INTO platform_action_transitions(action_id,state) VALUES(NEW.id,NEW.state);
 END IF;
 IF TG_OP='UPDATE' AND (NEW.state='rejected' OR (NEW.state='running' AND OLD.state='approved')) THEN
   INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason)
    VALUES(NEW.id,NEW.connection_id,'action/' || NEW.id,NEW.digest,NEW.action,'github:' || NEW.repo,NEW.state='running',
      CASE WHEN NEW.state='running' THEN 'dispatch' ELSE 'owner_rejected' END);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER record_action_transition AFTER INSERT OR UPDATE ON platform_actions
 FOR EACH ROW EXECUTE FUNCTION record_action_transition();
