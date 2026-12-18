type BackgroundTask = 'checks' | 'webhooks' | 'maintenance' | 'research' | 'actions';

/** Independent queues, with at most one active operation per queue in this process. */
export function startBackgroundWorkers(
  tasks: Record<'checks' | 'webhooks', () => Promise<unknown>> &
    Partial<Record<'maintenance' | 'research' | 'actions', () => Promise<unknown>>>,
  onError: (
    task: BackgroundTask,
    details: { category: 'timeout' | 'operation'; durationMs: number; failures: number },
  ) => void,
  pollIntervalMs = 500,
) {
  const workers = (Object.keys(tasks) as BackgroundTask[]).map((name) => {
    const task = tasks[name]!;
    let active: Promise<void> | undefined;
    let failures = 0;
    const interval = setInterval(() => {
      if (active) return;
      active = (async () => {
        const start = Date.now();
        try {
          await task();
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
    }, pollIntervalMs);
    return {
      cancel: () => clearInterval(interval),
      drain: () => active,
    };
  });
  let stopped: Promise<void> | undefined;
  return {
    stop(): Promise<void> {
      if (!stopped) {
        for (const worker of workers) worker.cancel();
        stopped = Promise.all(workers.map((worker) => worker.drain())).then(() => {});
      }
      return stopped;
    },
  };
}
