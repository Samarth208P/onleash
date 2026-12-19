ALTER TABLE organizations ADD COLUMN archived_at timestamptz,
  ADD CONSTRAINT archived_workspace_disabled CHECK (archived_at IS NULL OR disabled);

-- One outstanding offer per workspace. Removing either membership cancels it.
CREATE TABLE platform_transfers (
  organization_id uuid PRIMARY KEY,
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  sender text NOT NULL,
  recipient text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '5 minutes',
  CHECK (sender <> recipient),
  FOREIGN KEY (organization_id,sender) REFERENCES platform_memberships(organization_id,subject) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,recipient) REFERENCES platform_memberships(organization_id,subject) ON DELETE CASCADE
);
CREATE INDEX platform_transfers_recipient ON platform_transfers(recipient);
