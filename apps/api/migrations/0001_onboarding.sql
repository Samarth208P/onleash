CREATE TABLE organizations (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  api_key_hash text NOT NULL UNIQUE,
  disabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE agent_requests (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id),
  input jsonb NOT NULL,
  state text NOT NULL CHECK (state IN ('participant_action_required', 'provisioning', 'completed', 'action_required')),
  idempotency_key text NOT NULL,
  input_hash text NOT NULL,
  setup_token_hash text NOT NULL UNIQUE,
  setup_expires_at timestamptz NOT NULL,
  deadline timestamptz NOT NULL,
  latest_run_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, idempotency_key)
);
CREATE INDEX request_org_page ON agent_requests (organization_id, created_at DESC, id DESC);
CREATE TABLE agents (
  request_id uuid PRIMARY KEY REFERENCES agent_requests(id),
  record jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE check_runs (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES agent_requests(id),
  checks jsonb NOT NULL,
  idempotency_key text NOT NULL,
  input_hash text NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'completed', 'failed')),
  lease_token uuid,
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  result jsonb,
  UNIQUE (request_id, idempotency_key)
);
CREATE UNIQUE INDEX one_active_run ON check_runs(request_id) WHERE state IN ('queued', 'running');
CREATE INDEX runnable_jobs ON check_runs(state, lease_until, created_at);
ALTER TABLE agent_requests ADD CONSTRAINT latest_run_fk FOREIGN KEY(latest_run_id) REFERENCES check_runs(id);
CREATE TABLE steps (
  request_id uuid NOT NULL REFERENCES agent_requests(id),
  name text NOT NULL,
  data jsonb NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, name)
);
CREATE TABLE check_outcomes (
  run_id uuid NOT NULL REFERENCES check_runs(id),
  name text NOT NULL,
  outcome jsonb NOT NULL,
  PRIMARY KEY (run_id, name)
);
CREATE TABLE participant_checks (
  request_id uuid NOT NULL REFERENCES agent_requests(id),
  name text NOT NULL,
  outcome jsonb NOT NULL,
  PRIMARY KEY (request_id, name)
);
CREATE TABLE challenges (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES agent_requests(id),
  kind text NOT NULL CHECK (kind IN ('wallet', 'agent')),
  data jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX challenge_request ON challenges(request_id, kind, created_at);
CREATE TABLE outbox (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES agent_requests(id),
  run_id uuid NOT NULL UNIQUE REFERENCES check_runs(id),
  url text NOT NULL,
  envelope jsonb NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'delivering', 'delivered', 'dead')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  last_status integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deliverable_jobs ON outbox(state, next_attempt_at);
CREATE TABLE rate_buckets (
  subject text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  count integer NOT NULL
);
