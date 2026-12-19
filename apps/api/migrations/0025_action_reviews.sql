-- A manual decision is an owner observation, separate from provider receipts.
CREATE TABLE platform_action_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action_id uuid NOT NULL REFERENCES platform_actions(id),
  reviewer text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('confirmed', 'not_found', 'inconclusive')),
  evidence text NOT NULL CHECK (length(btrim(evidence)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX platform_review_history ON platform_action_reviews(action_id, created_at, id);
CREATE UNIQUE INDEX platform_review_resolution ON platform_action_reviews(action_id)
  WHERE outcome <> 'inconclusive';
CREATE TRIGGER immutable_action_review BEFORE UPDATE OR DELETE ON platform_action_reviews
  FOR EACH ROW EXECUTE FUNCTION reject_scope_change();
