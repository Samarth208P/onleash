-- A manual retry authorizes exactly one attempt number, even after a crash.
ALTER TABLE outbox
  ADD COLUMN retried_at timestamptz,
  ADD COLUMN retry_attempt integer CHECK (retry_attempt > 0),
  ADD COLUMN retry_expires_at timestamptz,
  ADD CONSTRAINT recovery_complete CHECK (
    num_nonnulls(retried_at, retry_attempt, retry_expires_at) IN (0,3)
  );
