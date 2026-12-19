-- Existing sessions and sessions minted by a link operation carry no recovery proof.
ALTER TABLE platform_sessions
  ADD COLUMN login_method text CHECK (login_method IN ('wallet','github','passkey')),
  ADD COLUMN login_passkey text REFERENCES platform_passkeys(credential_id) ON DELETE SET NULL;
CREATE INDEX session_login_passkey ON platform_sessions(login_passkey) WHERE login_passkey IS NOT NULL;

-- Keep the identity reserved so a disabled wallet cannot recreate the owner's subject.
CREATE TABLE platform_recovery_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES platform_accounts(id),
  lost text NOT NULL CHECK (lost IN ('wallet','github')),
  proof text CHECK (proof IN ('wallet','github','passkey')),
  outcome text NOT NULL CHECK (outcome IN ('suspended','disabled')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (outcome='suspended' OR (proof IS NOT NULL AND proof<>lost))
);
CREATE UNIQUE INDEX recovery_disabled ON platform_recovery_events(account_id,lost)
  WHERE outcome='disabled';
CREATE TRIGGER immutable_recovery_event BEFORE UPDATE OR DELETE ON platform_recovery_events
  FOR EACH ROW EXECUTE FUNCTION reject_scope_change();
