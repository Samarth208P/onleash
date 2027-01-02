-- Keep these thresholds aligned with queue-status.sql. Only the latest
-- approval matters: waiting on an owner is not a dispatch delay.
WITH waiting AS (
  SELECT coalesce((
    SELECT max(t.created_at)
    FROM platform_action_transitions t
    WHERE t.action_id = a.id AND t.state = 'approved'
  ), a.created_at) AS since
  FROM platform_actions a
  WHERE a.state = 'approved'
)
SELECT json_build_object(
  'dispatch_warning', coalesce(min(since) <= now() - interval '30 seconds', false),
  'stalled', coalesce(min(since) <= now() - interval '60 seconds', false)
) AS status
FROM waiting;
