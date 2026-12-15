import { z } from 'zod';

/**
 * Runtime metrics for one qualification request, computed by onleash from its own records. Every
 * value says where it came from: `measured` by onleash, or `unknown` when onleash cannot observe it.
 * Nothing here is self-reported by an agent. Durations are milliseconds.
 */
const duration = z.number().int().nonnegative().nullable();
export const runtimeMetricsSchema = z
  .object({
    request_id: z.string().uuid(),
    agent_mode: z.enum(['provisioned', 'connected']).nullable(),
    /** Request created until the participant finished and the first check run was queued. */
    participant_ms: duration,
    /** First check run queued until the agent record was stored (provisioning or connection). */
    setup_ms: duration,
    health_check: z
      .object({
        result: z.string(),
        latency_ms: duration,
        observed_at: z.string().datetime(),
      })
      .nullable(),
    /** The latest completed run, queue wait included. */
    run_ms: duration,
    /** The latest `sample_task` research job's own duration. */
    sample_task_ms: duration,
    runs_completed: z.number().int().nonnegative(),
    cost: z
      .object({
        amount_usd: z.number().nonnegative().nullable(),
        source: z.enum(['measured', 'unknown']),
        note: z.string().max(200),
      })
      .nullable(),
  })
  .strict();
export type RuntimeMetrics = z.infer<typeof runtimeMetricsSchema>;
