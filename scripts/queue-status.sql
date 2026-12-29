-- Run with psql -X -v ON_ERROR_STOP=1 -At against the runtime schema.
-- One snapshot, aggregate counts only. No credentials, payloads or provider URLs.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
WITH queues(name) AS (VALUES ('actions'), ('research'), ('checks'), ('webhooks')),
-- Measure worker latency from approval. A proposal can spend minutes with the owner.
waiting AS (
  SELECT p.id, p.state, p.created_at, p.expires_at,
    COALESCE((SELECT max(t.created_at) FROM platform_action_transitions t
      WHERE t.action_id=p.id AND t.state=p.state),p.created_at) AS since
  FROM platform_actions p WHERE p.state IN ('pending','approved','unknown')
),
-- Only the first transition into running counts as a claim. Retries and
-- read-back can never increase measured throughput.
recent AS (
  SELECT action_id, min(created_at) FILTER (WHERE state='running') AS recent_claim,
    bool_or(state='failed') AS failed, bool_or(state='verified') AS verified,
    bool_or(state='manual_review') AS manual_review
  FROM platform_action_transitions
  WHERE created_at>=now()-interval '15 minutes'
    AND state IN ('running','failed','verified','manual_review')
  GROUP BY action_id
),
timings AS (
  SELECT r.*, p.action, p.created_at, p.expires_at,
    CASE WHEN recent_claim IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM platform_action_transitions t WHERE t.action_id=r.action_id
        AND t.state='running' AND t.created_at<now()-interval '15 minutes'
    ) THEN recent_claim END AS claimed_at,
    (SELECT min(t.created_at) FROM platform_action_transitions t
       WHERE t.action_id=p.id AND t.state='approved') AS approved_at
  FROM recent r JOIN platform_actions p ON p.id=r.action_id
),
progress AS (
  SELECT 15 AS window_minutes,
    count(claimed_at) AS claimed,
    count(*) FILTER (WHERE verified) AS verified,
    count(*) FILTER (WHERE failed) AS failed,
    count(*) FILTER (WHERE manual_review) AS sent_to_review,
    round(percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM approved_at-created_at)*1000)
      FILTER (WHERE action='github:comment' AND claimed_at IS NOT NULL)) AS owner_wait_p95_ms,
    round(percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM claimed_at-approved_at)*1000)) AS approval_to_claim_p95_ms,
    floor(min(extract(epoch FROM expires_at-claimed_at)*1000)) AS remaining_at_claim_min_ms,
    (SELECT coalesce(floor(extract(epoch FROM now()-min(created_at))),0) FROM waiting
      WHERE state='pending' AND expires_at>now()) AS oldest_owner_wait_seconds,
    (SELECT coalesce(floor(extract(epoch FROM now()-min(since))),0) FROM waiting
      WHERE state='approved') AS oldest_approved_seconds,
    (SELECT floor(extract(epoch FROM min(expires_at)-now())) FROM waiting
      WHERE state='approved') AS shortest_remaining_seconds,
    -- Reserve time for polling and notification before the one-minute deadline.
    EXISTS (SELECT 1 FROM waiting WHERE state='approved' AND since<=now()-interval '30 seconds') AS dispatch_warning,
    EXISTS (SELECT 1 FROM waiting WHERE state='approved' AND since<=now()-interval '60 seconds') AS stalled
  FROM timings
),
work(queue, due_at, leased, review) AS (
  SELECT 'actions', since, false, false FROM waiting WHERE state IN ('approved','unknown')
  UNION ALL
  SELECT 'actions', CASE WHEN state='running' THEN lease_until END,
    state='running' AND lease_token IS NOT NULL,
    state='manual_review' AND NOT EXISTS (SELECT 1 FROM platform_action_reviews r WHERE r.action_id=platform_actions.id AND r.outcome<>'inconclusive')
  FROM platform_actions WHERE state IN ('running','manual_review')
  UNION ALL
  SELECT 'research', CASE WHEN state='queued' THEN available_at ELSE lease_until END,
    state='running', false FROM platform_jobs WHERE state IN ('queued','running')
  UNION ALL
  SELECT 'checks', CASE WHEN state='queued' THEN created_at ELSE lease_until END,
    state='running', false FROM check_runs WHERE state IN ('queued','running')
  UNION ALL
  SELECT 'webhooks', CASE WHEN state='pending' THEN next_attempt_at
         WHEN state='delivering' THEN lease_until END,
    state='delivering', state='dead' FROM outbox WHERE state IN ('pending','delivering','dead')
),
db_health AS (
  SELECT pg_database_size(current_database()) AS size_bytes,
    current_setting('max_connections')::int AS max_connections,
    count(*) AS client_connections,
    count(*) FILTER (WHERE application_name='leash-api' AND datname=current_database()) AS app_connections,
    count(*) FILTER (WHERE application_name='leash-api' AND datname=current_database() AND state='active') AS active,
    count(*) FILTER (WHERE application_name='leash-api' AND datname=current_database() AND wait_event_type='Lock') AS lock_waiters
  FROM pg_stat_activity WHERE backend_type='client backend'
),
-- Mirrors installationBudget. An expired window restores capacity unless
-- a provider-directed backoff is still active. Ignore removed installations.
budgets AS (
  SELECT CASE WHEN b.window_start>now()-interval '1 minute' THEN 60-b.requests ELSE 60 END AS slots,
    greatest(b.blocked_until, CASE WHEN b.requests>=60 THEN b.window_start+interval '1 minute' END,now()) AS retry_at
  FROM platform_github_bindings g JOIN organizations o ON o.id=g.organization_id
  LEFT JOIN platform_github_budgets b ON b.installation_id=g.installation_id::text
  WHERE g.revoked_at IS NULL AND NOT o.disabled
),
provider AS (
  SELECT count(*) AS installations, count(*) FILTER (WHERE retry_at>now()) AS blocked,
    min(CASE WHEN retry_at>now() THEN 0 ELSE slots END) AS minimum_remaining,
    coalesce(ceil(extract(epoch FROM max(retry_at)-now())),0) AS longest_wait_seconds
  FROM budgets
),
snapshot AS (
  SELECT name,
    count(*) FILTER (WHERE due_at<=now()) AS ready,
    count(*) FILTER (WHERE leased AND due_at<=now()) AS expired_leases,
    count(*) FILTER (WHERE leased AND due_at>now()) AS leased,
    count(*) FILTER (WHERE NOT leased AND due_at>now()) AS deferred,
    count(*) FILTER (WHERE review) AS needs_review,
    coalesce(floor(extract(epoch FROM now()-min(due_at) FILTER (WHERE due_at<=now()))),0) AS oldest_due_seconds
  FROM queues LEFT JOIN work ON queue=name GROUP BY name
)
SELECT json_build_object(
  'observed_at',now(),
  'schema_version',(SELECT max(version) FROM leash_migrations),
  'pending_owner',(SELECT count(*) FROM platform_actions WHERE state='pending' AND expires_at>now()),
  'actions',(SELECT row_to_json(progress) FROM progress),
  'database',(SELECT row_to_json(db_health) FROM db_health),
  'provider',(SELECT row_to_json(provider) FROM provider),
  'queues',json_agg(snapshot ORDER BY name)
) FROM snapshot;
COMMIT;
