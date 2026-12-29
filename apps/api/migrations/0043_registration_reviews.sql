-- Challenges already in flight cannot authorize a reviewed registration.
ALTER TABLE platform_challenges ADD COLUMN issued_at timestamptz NOT NULL DEFAULT '-infinity',
  ALTER COLUMN issued_at SET DEFAULT clock_timestamp();

CREATE TABLE platform_registration_reviews (
  account_id uuid NOT NULL REFERENCES platform_accounts(id),
  provider text NOT NULL CHECK (provider IN ('github','wallet')),
  marker text NOT NULL CHECK (marker ~ '^deleted:[0-9a-f]{64}$'),
  case_ref text UNIQUE CHECK (case_ref ~ '^CASE-[1-9][0-9]{0,11}$'),
  recorded_by text DEFAULT session_user,
  reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (account_id,provider)
);
CREATE INDEX registration_review_lookup ON platform_registration_reviews(provider,marker,reviewed_at DESC);
-- Operator details expire separately from the replay boundary.
CREATE FUNCTION guard_registration_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' AND NEW.case_ref IS NOT NULL AND NEW.recorded_by=session_user THEN
    RETURN NEW;
  END IF;
  IF TG_OP='UPDATE' AND OLD.reviewed_at<=now()-interval '720 hours'
    AND OLD.case_ref IS NOT NULL AND NEW.case_ref IS NULL AND NEW.recorded_by IS NULL
    AND current_setting('onleash.recovery_retention',true)=OLD.account_id::text
    AND (to_jsonb(OLD)-'case_ref'-'recorded_by')=(to_jsonb(NEW)-'case_ref'-'recorded_by')
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Invalid registration review change' USING ERRCODE='23514';
END $$;
CREATE TRIGGER protect_registration_review BEFORE INSERT OR UPDATE OR DELETE ON platform_registration_reviews
  FOR EACH ROW EXECUTE FUNCTION guard_registration_review();
