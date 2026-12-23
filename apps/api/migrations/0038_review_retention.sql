-- A closed review is an owner observation, never a provider receipt.
CREATE FUNCTION review_expired(operation uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT FROM platform_action_reviews
    WHERE action_id=operation AND outcome IN ('confirmed','not_found')
      AND created_at<=now()-interval '720 hours')
    AND NOT EXISTS (SELECT FROM platform_action_reviews
      WHERE action_id=operation AND created_at>now()-interval '720 hours')
$$;

CREATE OR REPLACE FUNCTION execution_resolved(workspace uuid, operation uuid, category text)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN category='research' THEN EXISTS (
    SELECT FROM platform_jobs
    WHERE organization_id=workspace AND id=operation AND finished_at IS NOT NULL
      AND state IN ('succeeded','failed','cancelled')
  ) ELSE EXISTS (
    SELECT FROM platform_actions
    WHERE organization_id=workspace AND id=operation
      AND (action='github:comment')=(category='comment')
      AND (state IN ('verified','failed','cancelled','expired','rejected')
        OR (state='manual_review' AND lease_token IS NULL AND lease_until IS NULL
            AND review_expired(operation)))
  ) END
$$;

-- Delete inconclusive notes first, while the closing decision is still visible.
-- The API and worker retain no UPDATE or DELETE permission on reviews.
CREATE FUNCTION guard_review_retention() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' AND OLD.created_at<=now()-interval '720 hours'
    AND EXISTS (
      SELECT FROM platform_actions p JOIN platform_connections c ON c.id=p.connection_id
      WHERE p.id=OLD.action_id AND p.state='manual_review'
        AND p.organization_id::text=current_setting('onleash.review_retention',true)
        AND least(c.expires_at,c.revoked_at)<=now()-interval '720 hours'
        AND p.lease_token IS NULL AND p.lease_until IS NULL
        AND review_expired(p.id)
    )
  THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Protected action review' USING ERRCODE='23514';
END $$;
DROP TRIGGER immutable_action_review ON platform_action_reviews;
CREATE TRIGGER immutable_action_review BEFORE UPDATE OR DELETE ON platform_action_reviews
  FOR EACH ROW EXECUTE FUNCTION guard_review_retention();

-- A surviving parent without its closing decision would reappear in the queue.
CREATE FUNCTION require_action_removal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT FROM platform_actions WHERE id=OLD.action_id) THEN
    RAISE EXCEPTION 'Review retention requires removing the parent action' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER review_parent_removal AFTER DELETE ON platform_action_reviews
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_action_removal();
