-- Installation IDs survive workspace rebinding. No credentials or payloads.
CREATE TABLE platform_github_budgets (
  installation_id text PRIMARY KEY CHECK (installation_id ~ '^[1-9][0-9]*$'),
  window_start timestamptz NOT NULL DEFAULT clock_timestamp(),
  requests integer NOT NULL DEFAULT 0 CHECK (requests BETWEEN 0 AND 60),
  blocked_until timestamptz
);
