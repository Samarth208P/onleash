-- A dispatch may be retried only after an explicit pre-write failure.
-- Existing attempts default to ordinal 1 and have no retry authorization.
ALTER TABLE platform_action_attempts
  DROP CONSTRAINT platform_action_attempts_action_id_kind_key,
  ADD COLUMN ordinal smallint NOT NULL DEFAULT 1 CHECK (ordinal BETWEEN 1 AND 3),
  ADD COLUMN retry_at timestamptz,
  ADD CONSTRAINT action_attempt_number UNIQUE (action_id, kind, ordinal),
  ADD CONSTRAINT action_attempt_retry CHECK (retry_at IS NULL OR (kind='dispatch' AND ordinal<3));
CREATE UNIQUE INDEX action_single_reconciliation
  ON platform_action_attempts(action_id) WHERE kind='reconcile';
CREATE INDEX action_backlog ON platform_actions(connection_id,expires_at)
  WHERE state IN ('pending','approved','running','unknown');
