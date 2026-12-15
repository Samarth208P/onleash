import type { AgentRecord, RuntimeMetrics } from '@onleash/shared';
import type { Database, RequestRow } from './database.js';

const ms = (from: Date | null | undefined, to: Date | null | undefined) =>
  from && to ? Math.max(0, to.getTime() - from.getTime()) : null;
const whole = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;

/** M4 runtime metrics, read from existing request, run, agent and outcome records. */
export async function runtimeMetrics(sql: Database, row: RequestRow): Promise<RuntimeMetrics> {
  const [first] = await sql<
    { created_at: Date }[]
  >`SELECT created_at FROM check_runs WHERE request_id = ${row.id} ORDER BY created_at LIMIT 1`;
  const [agent] = await sql<
    { record: AgentRecord; created_at: Date }[]
  >`SELECT record, created_at FROM agents WHERE request_id = ${row.id}`;
  const [latest] = await sql<
    { created_at: Date; completed_at: Date; completed: number }[]
  >`SELECT created_at, completed_at, count(*) OVER ()::int AS completed FROM check_runs
    WHERE request_id = ${row.id} AND state = 'completed' AND completed_at IS NOT NULL
    ORDER BY completed_at DESC LIMIT 1`;
  const outcome = async (name: string) =>
    (
      await sql<
        { outcome: { result: string; observed_at: string; detail?: Record<string, unknown> } }[]
      >`SELECT o.outcome FROM check_outcomes o JOIN check_runs r ON r.id = o.run_id
        WHERE r.request_id = ${row.id} AND o.name = ${name} ORDER BY r.created_at DESC LIMIT 1`
    )[0]?.outcome;
  const runtime = await outcome('runtime'),
    sample = await outcome('sample_task');
  const mode = agent?.record.mode ?? null;
  return {
    request_id: row.id,
    agent_mode: mode,
    participant_ms: ms(row.created_at, first?.created_at),
    setup_ms: ms(first?.created_at, agent?.created_at),
    health_check: runtime
      ? {
          result: runtime.result,
          latency_ms: whole(runtime.detail?.latency_ms),
          observed_at: new Date(runtime.observed_at).toISOString(),
        }
      : null,
    run_ms: ms(latest?.created_at, latest?.completed_at),
    sample_task_ms: whole(sample?.detail?.duration_ms),
    runs_completed: latest?.completed ?? 0,
    cost:
      mode === 'provisioned'
        ? {
            amount_usd: 0,
            source: 'measured',
            note: 'The managed runtime calls no model or paid API.',
          }
        : mode === 'connected'
          ? {
              amount_usd: null,
              source: 'unknown',
              note: "onleash cannot see an existing agent's own costs.",
            }
          : null,
  };
}
