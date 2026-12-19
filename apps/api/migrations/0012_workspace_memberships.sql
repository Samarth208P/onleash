-- Preserve the legacy ownership map as a reference for upgrade reconciliation.
CREATE TABLE platform_memberships (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  subject text NOT NULL REFERENCES platform_accounts(subject),
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, subject)
);
CREATE INDEX platform_memberships_by_subject ON platform_memberships(subject, role, organization_id);
INSERT INTO platform_memberships(organization_id, subject, role, created_at)
  SELECT organization_id, owner, 'owner', created_at FROM platform_organization_owners;

-- Older organization sessions do not distinguish human and key-based logins.
DELETE FROM platform_sessions WHERE role = 'organization';
ALTER TABLE platform_sessions
  ADD COLUMN parent_session_id uuid REFERENCES platform_sessions(id) ON DELETE CASCADE,
  ADD COLUMN integration_session boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT platform_session_origin CHECK (
    (role = 'owner' AND parent_session_id IS NULL AND NOT integration_session)
    OR (role = 'organization' AND ((parent_session_id IS NOT NULL) <> integration_session))
  );
CREATE INDEX platform_sessions_parent ON platform_sessions(parent_session_id)
  WHERE parent_session_id IS NOT NULL;
