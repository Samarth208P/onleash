import type { Database } from './database.js';
import type { TransactionSql } from 'postgres';
import { ApiError } from './errors.js';

// See docs/DECISIONS.md. Installations are additionally constrained by a unique index.
export const plan = Object.freeze({
  ownedWorkspaces: 3,
  members: 5,
  connectedAgents: 5,
  installations: 1,
  outstandingProposals: 20,
  dailyExecutions: 50,
  dailyComments: 10,
  reset: '00:00 UTC',
});

// A paused grant reserves its seat so resuming cannot exceed capacity. A second
// event for the same agent consumes no additional seat.
export async function reserveAgentSeat(tx: TransactionSql, org: string, agent: string) {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'seats:' + org},0))`;
  const [full] = await tx`SELECT 1 FROM platform_connections c
    JOIN platform_events e ON e.id=c.event_id JOIN platform_agents a ON a.id=c.agent_id
    WHERE e.organization_id=${org} AND c.agent_id<>${agent}
      AND e.closed_at IS NULL AND c.revoked_at IS NULL AND a.disabled_at IS NULL
      AND least(c.expires_at,e.expires_at)>clock_timestamp() AND c.used_calls<c.max_calls
    GROUP BY c.agent_id OFFSET ${plan.connectedAgents - 1} LIMIT 1`;
  if (full)
    throw new ApiError(
      409,
      'agent_limit',
      'This workspace has reached its connected agent limit. Revoke unused access first.',
    );
}

type ExecutionKind = 'read' | 'comment' | 'research';
type Usage = { executions: number; comments: number; resets_at: Date; observed_at: Date };
export async function workspaceUsage(sql: Database | TransactionSql, org: string) {
  const [usage] = await sql<
    Usage[]
  >`WITH sample AS MATERIALIZED (SELECT clock_timestamp() AS observed_at),
 bounds AS (SELECT observed_at,date_trunc('day',observed_at,'UTC') AS start_at FROM sample)
 SELECT observed_at, start_at + interval '24 hours' AS resets_at,
 count(u.operation_id)::int AS executions,
 (count(*) FILTER (WHERE u.kind='comment'))::int AS comments
 FROM bounds LEFT JOIN platform_execution_usage u ON u.organization_id=${org}
 AND u.charged_at>=start_at AND u.charged_at<start_at+interval '24 hours'
 GROUP BY observed_at,start_at`;
  return usage!;
}

// Workers hold the operation lock first. Serialize the capacity decision for
// this workspace only, then commit the charge and lease in one transaction.
export async function reserveExecution(
  tx: TransactionSql,
  org: string,
  id: string,
  kind: ExecutionKind,
) {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'execution:' + org},0))`;
  const [prior] =
    await tx`SELECT kind FROM platform_execution_usage WHERE organization_id=${org} AND operation_id=${id}`;
  if (prior) return prior.kind === kind;
  const usage = await workspaceUsage(tx, org);
  if (
    usage.executions >= plan.dailyExecutions ||
    (kind === 'comment' && usage.comments >= plan.dailyComments)
  )
    return false;
  await tx`INSERT INTO platform_execution_usage(organization_id,operation_id,kind,charged_at)
 VALUES (${org},${id},${kind},${usage.observed_at})`;
  return true;
}

export async function planSnapshot(sql: Database, org: string) {
  const [usage, [resources]] = await Promise.all([
    workspaceUsage(sql, org),
    sql`SELECT
 workspace_suspended(${org}) AS suspended,
 (SELECT count(*)::int FROM platform_memberships WHERE organization_id=${org}) AS members,
 (SELECT count(*)::int FROM platform_github_bindings WHERE organization_id=${org} AND revoked_at IS NULL) AS installations,
 (SELECT count(DISTINCT c.agent_id)::int FROM platform_connections c JOIN platform_events e ON e.id=c.event_id JOIN platform_agents a ON a.id=c.agent_id
 WHERE e.organization_id=${org} AND e.closed_at IS NULL AND c.revoked_at IS NULL AND a.disabled_at IS NULL
 AND least(c.expires_at,e.expires_at)>now() AND c.used_calls<c.max_calls) AS agents`,
  ]);
  const remaining = Math.max(0, plan.dailyExecutions - usage.executions);
  return {
    ...usage,
    ...resources,
    limits: plan,
    remaining_executions: remaining,
    remaining_comments: Math.max(0, Math.min(remaining, plan.dailyComments - usage.comments)),
  };
}
