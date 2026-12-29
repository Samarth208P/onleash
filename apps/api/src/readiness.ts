import { performance } from 'node:perf_hooks';
import { bounded } from './adapters.js';

export const readinessTimeoutMs = 5_000;

/** Keep the slot occupied until the database settles, even if callers already timed out. */
export function createReadinessCheck(observe: (signal: AbortSignal) => Promise<void>) {
  let active: Promise<void> | undefined;
  return () =>
    (active ??= bounded(
      (signal) =>
        Promise.resolve()
          .then(() => observe(signal))
          .finally(() => {
            active = undefined;
          }),
      readinessTimeoutMs,
    ));
}

// All queues in one worker share a short-lived successful observation. Start
// the freshness window before I/O so a slow check never extends the window.
export function createWorkerReadiness(observe: (signal: AbortSignal) => Promise<void>) {
  const check = createReadinessCheck(observe);
  let validUntil = 0;
  return async () => {
    const now = performance.now();
    if (now < validUntil) return;
    await check();
    validUntil = now + readinessTimeoutMs;
  };
}
