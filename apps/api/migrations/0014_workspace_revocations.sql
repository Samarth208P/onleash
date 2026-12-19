-- Keep access decisions independent of the audit log's retention period.
CREATE TABLE platform_removed_members (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  subject text NOT NULL REFERENCES platform_accounts(subject),
  PRIMARY KEY (organization_id,subject)
);

INSERT INTO platform_removed_members(organization_id,subject)
SELECT DISTINCT h.organization_id,a.subject
FROM platform_team_history h JOIN platform_accounts a ON a.id=h.target
WHERE h.operation='remove' AND h.allowed
AND NOT EXISTS (SELECT 1 FROM platform_memberships m
  WHERE m.organization_id=h.organization_id AND m.subject=a.subject);

-- Even a later rejoin must not reactivate pre-removal grants.
UPDATE platform_connections c SET revoked_at=now()
FROM platform_agents a,platform_events e,platform_accounts p,platform_team_history h
WHERE c.agent_id=a.id AND c.event_id=e.id AND a.owner=p.subject
  AND h.organization_id=e.organization_id AND h.target=p.id AND h.operation='remove' AND h.allowed
  AND c.revoked_at IS NULL AND (c.created_at<=h.created_at OR EXISTS (
    SELECT 1 FROM platform_removed_members r WHERE r.organization_id=e.organization_id AND r.subject=a.owner));

CREATE INDEX platform_team_history_page ON platform_team_history(organization_id,created_at DESC,id DESC);
DROP INDEX platform_team_history_recent;
