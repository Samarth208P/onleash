-- One private opt-in per topic. Destination URLs and their secrets stay outside SQL.
CREATE TABLE platform_notifications (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  topic text NOT NULL CHECK (topic IN ('executions','comments')),
  target_hash text NOT NULL CHECK (target_hash ~ '^[0-9a-f]{64}$'),
  enabled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  delivery_id uuid,
  expires_at timestamptz,
  next_at timestamptz,
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 4),
  PRIMARY KEY (organization_id,topic),
  CHECK ((delivery_id IS NULL AND expires_at IS NULL AND next_at IS NULL AND attempts=0)
      OR (delivery_id IS NOT NULL AND expires_at IS NOT NULL AND next_at IS NOT NULL))
);
CREATE INDEX notification_due ON platform_notifications(next_at) WHERE delivery_id IS NOT NULL;

-- Consent cannot pass to a new owner or survive archival.
CREATE FUNCTION clear_workspace_notifications() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='organizations' THEN
    DELETE FROM platform_notifications WHERE organization_id=OLD.id;
  ELSE
    DELETE FROM platform_notifications WHERE organization_id=OLD.organization_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER clear_archived_notifications AFTER UPDATE OF disabled ON organizations
  FOR EACH ROW WHEN (NEW.disabled) EXECUTE FUNCTION clear_workspace_notifications();
CREATE TRIGGER clear_owner_notifications AFTER UPDATE OF role,subject OR DELETE ON platform_memberships
  FOR EACH ROW WHEN (OLD.role='owner') EXECUTE FUNCTION clear_workspace_notifications();
