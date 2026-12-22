-- Keep the subject reserved while historical grants and audit rows reference it.
ALTER TABLE platform_accounts ADD COLUMN deleted_at timestamptz;

-- Serialize admission with closure even when a request authenticated earlier.
CREATE FUNCTION guard_deleted_account() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  closed_at timestamptz;
BEGIN
  IF TG_TABLE_NAME='platform_memberships' THEN
    SELECT deleted_at INTO closed_at FROM platform_accounts WHERE subject=NEW.subject FOR SHARE;
  ELSIF TG_TABLE_NAME='platform_invitations' THEN
    SELECT deleted_at INTO closed_at FROM platform_accounts WHERE id=NEW.recipient FOR SHARE;
  ELSE
    SELECT deleted_at INTO closed_at FROM platform_accounts WHERE subject=NEW.owner FOR SHARE;
  END IF;
  IF closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Account unavailable' USING ERRCODE='PDA01';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER active_member BEFORE INSERT OR UPDATE OF role ON platform_memberships
  FOR EACH ROW EXECUTE FUNCTION guard_deleted_account();
CREATE TRIGGER active_recipient BEFORE INSERT ON platform_invitations
  FOR EACH ROW EXECUTE FUNCTION guard_deleted_account();
CREATE TRIGGER active_agent_owner BEFORE INSERT ON platform_agents
  FOR EACH ROW EXECUTE FUNCTION guard_deleted_account();
