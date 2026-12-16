type BackgroundTask = 'checks' | 'webhooks' | 'maintenance' | 'research' | 'actions';

/** Independent queues, with at most one active operation per queue in this process. */
export function startBackgroundWorkers(
  tasks: Record<'checks' | 'webhooks', () => Promise<unknown>> &
    Partial<Record<'maintenance' | 'research' | 'actions', () => Promise<unknown>>>,
  onError: (task: BackgroundTask) => void,
  pollIntervalMs = 500,
) {
  const workers = (Object.keys(tasks) as BackgroundTask[]).map((name) => {
    const task = tasks[name]!;
    let active: Promise<void> | undefined;
    const interval = setInterval(() => {
      if (active) return;
      active = (async () => {
        try {
          await task();
        } catch {
          // Never pass provider errors to logs: they can contain URLs or credentials.
          onError(name);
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
