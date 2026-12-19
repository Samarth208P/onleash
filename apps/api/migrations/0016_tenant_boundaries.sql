-- Independent foreign keys do not prove that two IDs refer to the same request.
ALTER TABLE agent_requests ADD UNIQUE (id, organization_id);
ALTER TABLE check_runs ADD UNIQUE (id, request_id);
ALTER TABLE agent_requests ADD FOREIGN KEY (latest_run_id, id) REFERENCES check_runs(id, request_id);
ALTER TABLE consent_records ADD FOREIGN KEY (request_id, organization_id) REFERENCES agent_requests(id, organization_id);
ALTER TABLE outbox ADD FOREIGN KEY (run_id, request_id) REFERENCES check_runs(id, request_id);

ALTER TABLE platform_connections ADD UNIQUE (id, agent_id);
ALTER TABLE platform_decisions ADD UNIQUE (id, connection_id);
ALTER TABLE platform_jobs
  ADD FOREIGN KEY (decision_id, connection_id) REFERENCES platform_decisions(id, connection_id),
  ADD FOREIGN KEY (connection_id, agent_id) REFERENCES platform_connections(id, agent_id);
ALTER TABLE platform_actions
  ADD FOREIGN KEY (connection_id, agent_id) REFERENCES platform_connections(id, agent_id);

-- A grant, its event and the agent owner cannot be reassigned after issuance.
CREATE FUNCTION reject_scope_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Cannot reassign an existing record' USING ERRCODE='23514';
END $$;

CREATE TRIGGER event_scope BEFORE UPDATE ON platform_events FOR EACH ROW
  WHEN (OLD.organization_id IS DISTINCT FROM NEW.organization_id) EXECUTE FUNCTION reject_scope_change();
CREATE TRIGGER connection_scope BEFORE UPDATE ON platform_connections FOR EACH ROW
  WHEN (OLD.agent_id IS DISTINCT FROM NEW.agent_id OR OLD.event_id IS DISTINCT FROM NEW.event_id)
  EXECUTE FUNCTION reject_scope_change();
CREATE TRIGGER agent_scope BEFORE UPDATE ON platform_agents FOR EACH ROW
  WHEN (OLD.owner IS DISTINCT FROM NEW.owner) EXECUTE FUNCTION reject_scope_change();
CREATE TRIGGER request_scope BEFORE UPDATE ON agent_requests FOR EACH ROW
  WHEN (OLD.organization_id IS DISTINCT FROM NEW.organization_id) EXECUTE FUNCTION reject_scope_change();
CREATE TRIGGER job_scope BEFORE UPDATE ON platform_jobs FOR EACH ROW
  WHEN (OLD.organization_id IS DISTINCT FROM NEW.organization_id OR OLD.connection_id IS DISTINCT FROM NEW.connection_id
    OR OLD.agent_id IS DISTINCT FROM NEW.agent_id OR OLD.decision_id IS DISTINCT FROM NEW.decision_id)
  EXECUTE FUNCTION reject_scope_change();

-- Keep the event as the only source of the connection's workspace.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM (
      SELECT connection_id, organization_id FROM platform_jobs
      UNION ALL SELECT connection_id, organization_id FROM platform_actions
    ) work JOIN platform_connections c ON c.id=work.connection_id
    JOIN platform_events e ON e.id=c.event_id WHERE work.organization_id<>e.organization_id
  ) THEN
    RAISE EXCEPTION 'Existing work does not match its connection workspace' USING ERRCODE='23514';
  END IF;
END $$;

CREATE FUNCTION check_work_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM platform_connections c JOIN platform_events e ON e.id=c.event_id
    WHERE c.id=NEW.connection_id AND e.organization_id=NEW.organization_id
  ) THEN
    RAISE EXCEPTION 'Work does not match connection workspace' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER job_workspace BEFORE INSERT ON platform_jobs FOR EACH ROW EXECUTE FUNCTION check_work_scope();
CREATE TRIGGER action_workspace BEFORE INSERT ON platform_actions FOR EACH ROW EXECUTE FUNCTION check_work_scope();
