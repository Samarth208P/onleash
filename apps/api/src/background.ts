type BackgroundTask =
  'notifications' | 'checks' | 'webhooks' | 'maintenance' | 'research' | 'actions' | 'expiry';

function positiveLimit(raw: string | undefined, fallback: number, max: number) {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback;
}

function actionBudget() {
  return {
    count: positiveLimit(process.env.ONLEASH_ACTION_BATCH_COUNT, 10, 100),
    ms: positiveLimit(process.env.ONLEASH_ACTION_BATCH_MS, 4000, 120000),
  };
}

/** Independent queues, with at most one active operation per queue in this process. */
export function startBackgroundWorkers(
  tasks: Record<'checks' | 'webhooks', () => Promise<unknown>> &
    Partial<
      Record<
        'notifications' | 'maintenance' | 'research' | 'actions' | 'expiry',
        () => Promise<unknown>
      >
    >,
  onError: (
    task: BackgroundTask,
    details: { category: 'timeout' | 'operation'; durationMs: number; failures: number },
  ) => void,
  pollIntervalMs: number | 'once' = 500,
  beforeClaim?: () => Promise<void>,
) {
  const budget = actionBudget();
  let closing = false;
  const workers = (Object.keys(tasks) as BackgroundTask[]).map((name) => {
    const task = tasks[name]!;
    let active: Promise<void> | undefined;
    let failures = 0;
    // Action deadlines are short. Keep polling independently of enqueue
    // notifications and leave maintenance and other queues at their own cadence.
    const tick = () => {
      if (active) return;
      active = (async () => {
        const start = Date.now();
        try {
          // Only actions drain multiple items. Finish an active lease
          // even when the batch deadline or shutdown arrives mid-request.
          const limit = name === 'actions' ? budget.count : 1;
          for (let i = 0; i < limit && !closing; i++) {
            if (beforeClaim) await beforeClaim();
            // Shutdown or the batch deadline can arrive while checking readiness.
            if (closing || (i > 0 && Date.now() - start >= budget.ms)) break;
            if ((await task()) !== true) break;
          }
        } catch (error) {
          // Never pass provider errors to logs: they can contain URLs or credentials.
          onError(name, {
            category:
              error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)
                ? 'timeout'
                : 'operation',
            durationMs: Math.max(0, Date.now() - start),
            failures: ++failures,
          });
        }
      })().finally(() => {
        active = undefined;
      });
    };
    if (pollIntervalMs === 'once') tick();
    const interval =
      pollIntervalMs === 'once'
        ? undefined
        : setInterval(tick, name === 'actions' ? Math.min(1000, pollIntervalMs) : pollIntervalMs);
    return {
      cancel: () => clearInterval(interval),
      drain: () => active,
    };
  });
  const drain = async () => {
    await Promise.all(workers.map((worker) => worker.drain()));
  };
  let stopped: Promise<void> | undefined;
  return {
    drain,
    stop(): Promise<void> {
      if (!stopped) {
        closing = true;
        for (const worker of workers) worker.cancel();
        stopped = drain();
      }
      return stopped;
    },
  };
}
