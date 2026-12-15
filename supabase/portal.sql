-- Apply with the separate administrator connection. Provision leash_portal's password privately.
CREATE SCHEMA IF NOT EXISTS portal;
REVOKE ALL ON SCHEMA portal FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE IF NOT EXISTS portal.deliveries (
  delivery_id uuid PRIMARY KEY,
  request_id uuid NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS portal.unlocks (
  request_id uuid PRIMARY KEY, run_id uuid NOT NULL, unlocked boolean NOT NULL,
  status text NOT NULL, message text NOT NULL, reference text,
  issued_at timestamptz NOT NULL, decided_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON ALL TABLES IN SCHEMA portal FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA portal TO leash_portal;
GRANT SELECT, INSERT ON portal.deliveries TO leash_portal;
GRANT SELECT, INSERT, UPDATE ON portal.unlocks TO leash_portal;
ALTER TABLE portal.deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal.unlocks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS portal_backend ON portal.deliveries;
CREATE POLICY portal_backend ON portal.deliveries TO leash_portal USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS portal_backend ON portal.unlocks;
CREATE POLICY portal_backend ON portal.unlocks TO leash_portal USING (true) WITH CHECK (true);
