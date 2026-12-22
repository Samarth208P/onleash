-- Operator-only snapshot. No stored cohort, identifiers or per-workspace output.
WITH first_day AS (
  SELECT o.id, count(e.id) > 0 AS has_event, count(c.id) > 0 AS connected
  FROM organizations o
  LEFT JOIN platform_events e ON e.organization_id = o.id
    AND e.created_at >= o.created_at AND e.created_at < o.created_at + interval '24 hours'
  LEFT JOIN platform_connections c ON c.event_id = e.id
    AND c.created_at >= e.created_at AND c.created_at < o.created_at + interval '24 hours'
  WHERE o.created_at > now() - interval '336 hours'
    AND o.created_at <= now() - interval '24 hours'
  GROUP BY o.id
)
SELECT json_build_object(
  'started', count(*),
  'no_event', count(*) FILTER (WHERE NOT has_event),
  'no_connection', count(*) FILTER (WHERE has_event AND NOT connected),
  'connected', count(*) FILTER (WHERE connected)
) AS onboarding FROM first_day;
