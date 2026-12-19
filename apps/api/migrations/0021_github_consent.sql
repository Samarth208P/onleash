-- Keep untrusted callback input separate from the verified provider inventory.
ALTER TABLE platform_github_setup
  ADD COLUMN oauth_hash text UNIQUE,
  ADD COLUMN oauth_client text,
  ADD COLUMN redirect_uri text,
  ADD COLUMN proof_started_at timestamptz,
  ADD COLUMN review_id uuid UNIQUE,
  ADD COLUMN verified jsonb,
  ADD CONSTRAINT github_review_ready CHECK ((review_id IS NULL) = (verified IS NULL));

-- Pre-consent bindings have no trusted repository identity. Preserve history,
-- but require a new binding before dispatch can resume.
UPDATE platform_github_bindings SET revoked_at=now() WHERE revoked_at IS NULL;
ALTER TABLE platform_github_bindings
  ADD COLUMN account_id bigint CHECK (account_id > 0),
  ADD COLUMN installer_id bigint CHECK (installer_id > 0),
  ADD COLUMN authorized_by text,
  ADD COLUMN repository text,
  ADD COLUMN repository_id bigint CHECK (repository_id > 0),
  ADD COLUMN allow_issues boolean NOT NULL DEFAULT false,
  ADD COLUMN allow_comments boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT github_comment_requires_issues CHECK (NOT allow_comments OR allow_issues),
  ADD CONSTRAINT github_repository_required CHECK (
    revoked_at IS NOT NULL OR (repository_id IS NOT NULL AND repository IS NOT NULL)
  );

CREATE OR REPLACE FUNCTION guard_github_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR
     (to_jsonb(NEW) - 'revoked_at') IS DISTINCT FROM (to_jsonb(OLD) - 'revoked_at')
  THEN
    RAISE EXCEPTION 'GitHub bindings may only be revoked once' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
