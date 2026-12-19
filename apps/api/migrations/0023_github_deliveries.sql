-- Deduplicate the authenticated payload, independent of unsigned headers.
CREATE TABLE platform_github_deliveries (
  payload_hash text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX github_setup_installation ON platform_github_setup(app_id, installation_id)
  WHERE installation_id IS NOT NULL;
