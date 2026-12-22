-- Only a maintenance operator may record a confirmed loss. Keep the
-- evidence itself outside the application and retain an opaque case ID.
CREATE TABLE platform_provider_suspensions (
  account_id uuid PRIMARY KEY REFERENCES platform_accounts(id),
  case_id uuid UNIQUE NOT NULL,
  recorded_by text NOT NULL DEFAULT session_user,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER immutable_provider_suspension BEFORE UPDATE OR DELETE ON platform_provider_suspensions
  FOR EACH ROW EXECUTE FUNCTION reject_scope_change();
