import type { Database } from './database.js';
import type { TransactionSql } from 'postgres';
import { ApiError } from './errors.js';

// See docs/DECISIONS.md. Installations are additionally constrained by a unique index.
export const plan = Object.freeze({
  ownedWorkspaces: 3,
  members: 5,
  connectedAgents: 5,
  installations: process.env.ONLEASH_MULTI_INSTALLATIONS === 'true' ? 3 : 1,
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
  // Enqueue only on a threshold crossing, in the same transaction as the
  // original reservation. A retry returns above without a second notification.
  const executions = usage.executions + 1 === plan.dailyExecutions;
  const comments = kind === 'comment' && usage.comments + 1 === plan.dailyComments;
  if (executions || comments)
    await tx`UPDATE platform_notifications SET delivery_id=gen_random_uuid(),
      expires_at=${usage.resets_at},next_at=now(),attempts=0
      WHERE organization_id=${org} AND enabled_at<=${usage.observed_at}
        AND ((topic='executions' AND ${executions}) OR (topic='comments' AND ${comments}))`;
  return true;
}

type UsageDay = {
  date: string;
  partial: boolean;
  reads: number;
  comments: number;
  research: number;
};

// The authenticated workspace fixes the scope. Generate calendar dates in UTC
// so a server's time zone and DST cannot shift the daily quota boundaries.
export async function workspaceTrends(sql: Database, org: string) {
  const days = await sql<UsageDay[]>`WITH workspace AS (
    SELECT (created_at AT TIME ZONE 'UTC')::date AS opened,
      (statement_timestamp() AT TIME ZONE 'UTC')::date AS today
    FROM organizations WHERE id=${org} AND NOT disabled
  ), calendar AS (
    SELECT today - offset_days AS day, opened, today
    FROM workspace CROSS JOIN generate_series(0, 6) AS series(offset_days)
    WHERE today - offset_days >= opened
  )
  SELECT to_char(day, 'YYYY-MM-DD') AS date, day IN (opened, today) AS partial,
    (count(*) FILTER (WHERE u.kind='read'))::int AS reads,
    (count(*) FILTER (WHERE u.kind='comment'))::int AS comments,
    (count(*) FILTER (WHERE u.kind='research'))::int AS research
  FROM calendar LEFT JOIN platform_execution_usage u ON u.organization_id=${org}
    AND u.charged_at >= (day::timestamp AT TIME ZONE 'UTC')
    AND u.charged_at < ((day + 1)::timestamp AT TIME ZONE 'UTC')
    AND u.charged_at <= statement_timestamp()
  GROUP BY day, opened, today ORDER BY day`;
  if (!days.length) throw new ApiError(404, 'not_found', 'Workspace unavailable');
  return { organization_id: org, days };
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
