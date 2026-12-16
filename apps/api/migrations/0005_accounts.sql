-- The subject key remains compatible with existing grants, jobs and organization
-- ownership. Identity changes never rewrite these keys or transfer resources.
CREATE TABLE platform_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject text UNIQUE NOT NULL CHECK (subject NOT LIKE 'org:%'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE platform_identities (
  account_id uuid NOT NULL REFERENCES platform_accounts(id),
  provider text NOT NULL CHECK (provider IN ('wallet','github')),
  provider_id text NOT NULL,
  linked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, provider_id),
  UNIQUE (account_id, provider)
);
INSERT INTO platform_accounts(subject)
  SELECT owner FROM platform_agents
  UNION SELECT owner FROM platform_organization_owners
  UNION SELECT owner FROM platform_agent_operations
  UNION SELECT owner FROM platform_sessions WHERE owner NOT LIKE 'org:%';
INSERT INTO platform_identities(account_id,provider,provider_id)
  SELECT id,'wallet',lower(subject) FROM platform_accounts WHERE subject ~ '^0x[0-9a-fA-F]{40}$';

ALTER TABLE platform_sessions
  ADD COLUMN id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN role text GENERATED ALWAYS AS
    (CASE WHEN owner LIKE 'org:%' THEN 'organization' ELSE 'owner' END) STORED;
-- Earlier sessions remain usable but cannot count as fresh proof for linking.
UPDATE platform_sessions SET created_at=expires_at-interval '1 hour';
CREATE INDEX platform_session_owner ON platform_sessions(owner,expires_at);
ALTER TABLE platform_challenges DROP CONSTRAINT platform_challenges_purpose_check;
ALTER TABLE platform_challenges ADD CONSTRAINT platform_challenges_purpose_check
  CHECK (purpose IN ('login','agent','github','wallet_link'));
