-- Apply as the schema owner to a fresh, dedicated login with no memberships.
-- The login and its service profile are provisioned separately.
GRANT USAGE ON SCHEMA leash TO onleash_monitor;
GRANT SELECT (id, state, created_at) ON leash.platform_actions TO onleash_monitor;
GRANT SELECT (action_id, state, created_at) ON leash.platform_action_transitions TO onleash_monitor;
