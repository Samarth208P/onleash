-- Only the operator role can append events. Runtime services read this ledger.
CREATE TABLE platform_dispatch_events (
  sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (CASE WHEN scope='global' THEN true ELSE scope=(scope::uuid)::text END),
  stopped boolean NOT NULL,
  reviewed_stop uuid UNIQUE REFERENCES platform_dispatch_events(id),
  operator_name text NOT NULL DEFAULT session_user,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (stopped = (reviewed_stop IS NULL))
);
CREATE INDEX dispatch_latest ON platform_dispatch_events (scope, sequence DESC);
