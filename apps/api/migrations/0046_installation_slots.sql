-- Old installations occupy slot one. Each installation remains exclusive to
-- one workspace and one repository, even when more slots are enabled.
ALTER TABLE platform_github_bindings ADD COLUMN slot smallint NOT NULL DEFAULT 1
  CHECK (slot BETWEEN 1 AND 3);
DROP INDEX github_active_workspace;
CREATE UNIQUE INDEX github_active_workspace_slot ON platform_github_bindings(organization_id,slot)
  WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX github_active_workspace_repository ON platform_github_bindings(organization_id,lower(repository))
  WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX github_active_workspace_repo_id ON platform_github_bindings(organization_id,repository_id)
  WHERE revoked_at IS NULL;

-- Retain a non-reusable UUID rather than an FK so retired installation
-- metadata can expire independently of long-lived connection records.
ALTER TABLE platform_connections ADD COLUMN github_binding_id uuid;
UPDATE platform_connections c SET github_binding_id=b.id
  FROM platform_events e JOIN platform_github_bindings b ON b.organization_id=e.organization_id
  WHERE c.event_id=e.id AND c.resource='github:' || b.repository AND b.revoked_at IS NULL
    AND b.created_at<=c.created_at AND c.revoked_at IS NULL AND e.closed_at IS NULL
    AND least(c.expires_at,e.expires_at)>now();

CREATE FUNCTION pin_connection_installation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.github_binding_id := NULL;
  IF NEW.resource LIKE 'github:%' THEN
    SELECT b.id INTO NEW.github_binding_id
    FROM platform_events e JOIN platform_github_bindings b ON b.organization_id=e.organization_id
    WHERE e.id=NEW.event_id AND b.revoked_at IS NULL AND NEW.resource='github:' || b.repository
    FOR SHARE OF b;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pin_connection_installation BEFORE INSERT ON platform_connections
  FOR EACH ROW EXECUTE FUNCTION pin_connection_installation();
CREATE TRIGGER preserve_connection_installation BEFORE UPDATE ON platform_connections
  FOR EACH ROW WHEN (OLD.github_binding_id IS DISTINCT FROM NEW.github_binding_id)
  EXECUTE FUNCTION reject_scope_change();
