CREATE TABLE platform_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  issuer text NOT NULL REFERENCES platform_accounts(subject),
  recipient uuid NOT NULL REFERENCES platform_accounts(id),
  role text NOT NULL CHECK (role IN ('admin','member')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  accepted_at timestamptz,
  cancelled_at timestamptz,
  CHECK (accepted_at IS NULL OR cancelled_at IS NULL)
);
CREATE INDEX platform_pending_invites ON platform_invitations(organization_id,expires_at)
  WHERE accepted_at IS NULL AND cancelled_at IS NULL;

CREATE TABLE platform_team_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  actor text NOT NULL REFERENCES platform_accounts(subject),
  operation text NOT NULL,
  target uuid NOT NULL,
  allowed boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX platform_team_history_recent ON platform_team_history(organization_id,created_at DESC);
