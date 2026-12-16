ALTER TABLE platform_challenges DROP CONSTRAINT platform_challenges_purpose_check;
ALTER TABLE platform_challenges ADD CONSTRAINT platform_challenges_purpose_check
 CHECK (purpose IN ('login','agent','github','wallet_link','rotate','passkey_login','passkey_enroll'));

CREATE TABLE platform_passkeys (
 credential_id text PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES platform_accounts(id),
 public_key bytea NOT NULL,
 counter bigint NOT NULL CHECK(counter>=0),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_passkey_owner ON platform_passkeys(account_id);
