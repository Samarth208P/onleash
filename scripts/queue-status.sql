-- Run with psql -X -v ON_ERROR_STOP=1 -At against the runtime schema.
-- One snapshot, aggregate counts only. No credentials, payloads or provider URLs.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
WITH queues(name) AS (VALUES ('actions'), ('research'), ('checks'), ('webhooks')),
work(queue, due_at, leased, review) AS (
  SELECT 'actions',
    CASE WHEN state IN ('approved','unknown') THEN created_at
         WHEN state='running' THEN lease_until END,
    state='running' AND lease_token IS NOT NULL,
    state='manual_review' AND NOT EXISTS (SELECT 1 FROM platform_action_reviews r WHERE r.action_id=platform_actions.id AND r.outcome<>'inconclusive')
  FROM platform_actions WHERE state IN ('approved','running','unknown','manual_review')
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
  'queues',json_agg(snapshot ORDER BY name)
) FROM snapshot;
COMMIT;
