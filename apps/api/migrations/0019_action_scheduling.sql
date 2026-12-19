-- The cursor is a position in UUID order, not a reference to a live tenant.
CREATE TABLE platform_action_cursor (
  singleton boolean PRIMARY KEY CHECK (singleton),
  last_organization_id uuid
);
INSERT INTO platform_action_cursor(singleton) VALUES (true);

CREATE INDEX platform_actions_schedule ON platform_actions
  (organization_id, expires_at, created_at, id)
  WHERE state IN ('approved', 'unknown', 'running');
