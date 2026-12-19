-- One reservation per logical operation, including across midnight and retries.
CREATE TABLE platform_execution_usage (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  operation_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('read','comment','research')),
  charged_at timestamptz NOT NULL,
  PRIMARY KEY (organization_id,operation_id)
);
CREATE INDEX execution_usage_window ON platform_execution_usage(organization_id,charged_at) INCLUDE (kind);

-- Preserve charges already incurred before cutover. No payloads or provider identifiers.
INSERT INTO platform_execution_usage(organization_id,operation_id,kind,charged_at)
  SELECT a.organization_id,a.id,CASE WHEN a.action='github:comment' THEN 'comment' ELSE 'read' END,t.created_at
  FROM platform_actions a JOIN platform_action_attempts t ON a.id=t.action_id
  WHERE t.kind='dispatch' AND t.ordinal=1
  UNION ALL
  SELECT organization_id,id,'research',started_at FROM platform_jobs WHERE started_at IS NOT NULL;
CREATE TRIGGER immutable_execution_usage BEFORE UPDATE OR DELETE ON platform_execution_usage
  FOR EACH ROW EXECUTE FUNCTION reject_scope_change();
