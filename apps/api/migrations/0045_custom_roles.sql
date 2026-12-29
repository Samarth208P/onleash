-- A custom role adds only explicitly selected capabilities to an ordinary member.
CREATE TABLE platform_custom_roles (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  manage_events boolean NOT NULL DEFAULT false,
  read_activity boolean NOT NULL DEFAULT false,
  revoke_connections boolean NOT NULL DEFAULT false,
  PRIMARY KEY (organization_id,id),
  CHECK (NOT revoke_connections OR read_activity)
);
CREATE UNIQUE INDEX custom_role_names ON platform_custom_roles(organization_id,lower(name));

ALTER TABLE platform_memberships ADD COLUMN custom_role_id uuid,
  ADD CONSTRAINT custom_role_member CHECK (custom_role_id IS NULL OR role='member'),
  ADD CONSTRAINT custom_role_scope FOREIGN KEY (organization_id,custom_role_id)
    REFERENCES platform_custom_roles(organization_id,id) ON DELETE SET NULL (custom_role_id);
ALTER TABLE platform_team_history ADD COLUMN role_change jsonb;

-- Promotion must not leave a dormant assignment that revives on demotion.
CREATE FUNCTION reset_member_custom_role() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.custom_role_id := NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER reset_member_custom_role BEFORE UPDATE OF role ON platform_memberships
  FOR EACH ROW WHEN (NEW.role IS DISTINCT FROM OLD.role)
  EXECUTE FUNCTION reset_member_custom_role();

CREATE FUNCTION retire_custom_roles() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM platform_custom_roles WHERE organization_id=OLD.id;
  RETURN NULL;
END $$;
CREATE TRIGGER retire_custom_roles AFTER UPDATE OF disabled ON organizations
  FOR EACH ROW WHEN (NEW.disabled) EXECUTE FUNCTION retire_custom_roles();
