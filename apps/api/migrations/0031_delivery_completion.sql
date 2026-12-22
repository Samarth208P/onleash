-- Record successful delivery time independently of the retry/backoff clock.
ALTER TABLE outbox ADD COLUMN delivered_at timestamptz, ADD COLUMN content_expired_at timestamptz;
-- Historical successful deliveries already advanced next_attempt_at when acknowledged.
-- Use that conservative upper bound where the precise acknowledgement time is unavailable.
UPDATE outbox SET delivered_at=greatest(created_at,next_attempt_at) WHERE state='delivered';

CREATE FUNCTION record_delivery_completion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.content_expired_at IS NOT NULL AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Expired delivery is immutable';
  END IF;
  IF NEW.state='delivered' AND (TG_OP='INSERT' OR OLD.state IS DISTINCT FROM NEW.state) THEN
    NEW.delivered_at=clock_timestamp();
  ELSIF NEW.state<>'delivered' THEN
    NEW.delivered_at=NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER record_delivery_completion BEFORE INSERT OR UPDATE ON outbox
  FOR EACH ROW EXECUTE FUNCTION record_delivery_completion();
ALTER TABLE outbox ADD CONSTRAINT delivery_completion_state CHECK ((delivered_at IS NOT NULL)=(state='delivered')),
  ADD CONSTRAINT delivery_expired_content CHECK (content_expired_at IS NULL OR (
    state='delivered' AND url='' AND envelope='{}'::jsonb AND attempts=0 AND last_status IS NULL
    AND retried_at IS NULL AND retry_attempt IS NULL AND retry_expires_at IS NULL
    AND lease_token IS NULL AND lease_until IS NULL AND next_attempt_at=delivered_at
  ));
CREATE INDEX delivered_content_expiry ON outbox(delivered_at,id) WHERE state='delivered' AND content_expired_at IS NULL;
