-- Provider-supplied installation IDs remain untrusted until independently verified.
CREATE TABLE platform_github_setup (
  state_hash text PRIMARY KEY,
  organization_id uuid NOT NULL,
  actor text NOT NULL,
  app_id bigint NOT NULL CHECK (app_id > 0),
  app_slug text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  installation_id bigint CHECK (installation_id > 0),
  FOREIGN KEY (organization_id, actor)
    REFERENCES platform_memberships(organization_id, subject) ON DELETE CASCADE,
  CHECK ((consumed_at IS NULL) = (installation_id IS NULL))
);
CREATE INDEX github_setup_expiry ON platform_github_setup(expires_at);
CREATE INDEX github_setup_membership ON platform_github_setup(organization_id, actor);
