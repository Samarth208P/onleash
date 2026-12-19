-- A new binding identity invalidates earlier proposals even on reinstall.
CREATE TABLE platform_github_bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  app_id bigint NOT NULL CHECK (app_id > 0),
  installation_id bigint NOT NULL CHECK (installation_id > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE UNIQUE INDEX github_active_workspace ON platform_github_bindings (organization_id)
  WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX github_active_installation ON platform_github_bindings (installation_id)
  WHERE revoked_at IS NULL;

-- Never restore an old digest by clearing a revocation.
CREATE FUNCTION guard_github_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR
     (NEW.id, NEW.organization_id, NEW.app_id, NEW.installation_id, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.organization_id, OLD.app_id, OLD.installation_id, OLD.created_at)
  THEN
    RAISE EXCEPTION 'GitHub bindings may only be revoked once' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER github_binding_revocation BEFORE UPDATE ON platform_github_bindings
  FOR EACH ROW EXECUTE FUNCTION guard_github_binding();
