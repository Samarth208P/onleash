import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startBackgroundWorkers } from '../src/background.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('background workers', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('drains one bounded batch without leaving a polling interval', async () => {
    vi.stubEnv('ONLEASH_ACTION_BATCH_COUNT', '2');
    const pending = deferred();
    const checks = vi.fn(() => pending.promise);
    const actions = vi.fn(async () => true);
    const webhooks = vi.fn(async () => true);
    const ready = vi.fn(async () => {});
    const workers = startBackgroundWorkers({ checks, actions, webhooks }, vi.fn(), 'once', ready);
    const done = vi.fn();
    const finished = workers.drain().then(done);
    await vi.advanceTimersByTimeAsync(10000);
    expect(done).not.toHaveBeenCalled();
    pending.resolve();
    await finished;
    expect(checks).toHaveBeenCalledTimes(1);
    expect(webhooks).toHaveBeenCalledTimes(1);
    expect(actions).toHaveBeenCalledTimes(2);
    expect(ready).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
    await workers.stop();
  });

  it('blocks every single-run claim when readiness fails', async () => {
    const claim = vi.fn();
    const report = vi.fn();
    const workers = startBackgroundWorkers(
      { checks: claim, webhooks: claim },
      report,
      'once',
      async () => {
        throw Error('sensitive');
      },
    );
    await workers.drain();
    expect(claim).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(report.mock.calls)).not.toContain('sensitive');
  });

  it.each(['checks', 'webhooks'] as const)(
    'keeps the other queue moving while %s is blocked without overlapping work',
    async (blocked) => {
      const pending = deferred();
      const other = blocked === 'checks' ? 'webhooks' : 'checks';
      const tasks = { checks: vi.fn(async () => {}), webhooks: vi.fn(async () => {}) };
      tasks[blocked].mockImplementationOnce(() => pending.promise);
      const workers = startBackgroundWorkers(tasks, vi.fn());
      await vi.advanceTimersByTimeAsync(2000);
      expect(tasks[blocked]).toHaveBeenCalledTimes(1);
      expect(tasks[other]).toHaveBeenCalledTimes(4);
      pending.resolve();
      await vi.advanceTimersByTimeAsync(500);
      expect(tasks[blocked]).toHaveBeenCalledTimes(2);
      await workers.stop();
    },
  );

  it('isolates synchronous and asynchronous failures and retries on the next tick', async () => {
    const checks = vi
      .fn(async () => {})
      .mockImplementationOnce(() => {
        throw new Error('sensitive provider error');
      });
    const webhooks = vi.fn(async () => {}).mockRejectedValueOnce(new Error('private URL'));
    const onError = vi.fn();
    const workers = startBackgroundWorkers({ checks, webhooks }, onError);
    await vi.advanceTimersByTimeAsync(1000);
    expect(checks).toHaveBeenCalledTimes(2);
    expect(webhooks).toHaveBeenCalledTimes(2);
    const details = { category: 'operation', durationMs: 0, failures: 1 };
    expect(onError.mock.calls).toEqual([
      ['checks', details],
      ['webhooks', details],
    ]);
    await workers.stop();
  });

  it('stops both timers immediately and waits for both active operations', async () => {
    const check = deferred();
    const delivery = deferred();
    const checks = vi.fn(() => check.promise);
    const webhooks = vi.fn(() => delivery.promise);
    const workers = startBackgroundWorkers({ checks, webhooks }, vi.fn());
    await vi.advanceTimersByTimeAsync(500);
    const stopped = workers.stop();
    expect(workers.stop()).toBe(stopped);
    const drained = vi.fn();
    void stopped.then(drained);
    check.resolve();
    await vi.advanceTimersByTimeAsync(2000);
    expect(drained).not.toHaveBeenCalled();
    expect(checks).toHaveBeenCalledTimes(1);
    expect(webhooks).toHaveBeenCalledTimes(1);
    delivery.resolve();
    await stopped;
    expect(drained).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('can stop before the first tick without claiming any work', async () => {
    const checks = vi.fn(async () => {});
    const webhooks = vi.fn(async () => {});
    const workers = startBackgroundWorkers({ checks, webhooks }, vi.fn());
    await workers.stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(checks).not.toHaveBeenCalled();
    expect(webhooks).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('recovers from a dropped action poll without speeding up unrelated queues', async () => {
    const actions = vi.fn(async () => false).mockRejectedValueOnce(Error('missed poll'));
    const checks = vi.fn(async () => {});
    const errors = vi.fn();
    const workers = startBackgroundWorkers(
      { actions, checks, webhooks: async () => {} },
      errors,
      5000,
    );
    try {
      await vi.advanceTimersByTimeAsync(2000);
      expect(actions).toHaveBeenCalledTimes(2);
      expect(errors).toHaveBeenCalledTimes(1);
      expect(checks).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(3000);
      expect(checks).toHaveBeenCalledTimes(1);
      expect(actions).toHaveBeenCalledTimes(5);
    } finally {
      await workers.stop();
    }
  });
  it('drains actions to the count budget and yields until the next tick', async () => {
    vi.stubEnv('ONLEASH_ACTION_BATCH_COUNT', '3');
    const actions = vi.fn(async () => true);
    const workers = startBackgroundWorkers(
      { checks: async () => {}, webhooks: async () => {}, actions },
      vi.fn(),
      500,
    );
    await vi.advanceTimersByTimeAsync(500);
    expect(actions).toHaveBeenCalledTimes(3);
    actions.mockResolvedValue(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(actions).toHaveBeenCalledTimes(4);
    await workers.stop();
  });
  it('stops claiming when elapsed time runs out or shutdown begins', async () => {
    vi.stubEnv('ONLEASH_ACTION_BATCH_MS', '100');
    const gate = deferred();
    const actions = vi
      .fn(async () => true)
      .mockImplementationOnce(async () => {
        vi.setSystemTime(Date.now() + 101);
        return true;
      })
      .mockImplementationOnce(async () => {
        await gate.promise;
        return true;
      });
    const workers = startBackgroundWorkers(
      { checks: async () => {}, webhooks: async () => {}, actions },
      vi.fn(),
      500,
    );
    await vi.advanceTimersByTimeAsync(500);
    expect(actions).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    const stop = workers.stop();
    gate.resolve();
    await stop;
    expect(actions).toHaveBeenCalledTimes(2);
  });
  it('runs an optional maintenance task on its own queue', async () => {
    const tasks = {
      checks: vi.fn(async () => {}),
      webhooks: vi.fn(async () => {}),
      maintenance: vi.fn(async () => {}),
    };
    const workers = startBackgroundWorkers(tasks, vi.fn());
    await vi.advanceTimersByTimeAsync(1000);
    expect(tasks.maintenance).toHaveBeenCalledTimes(2);
    await workers.stop();
  });
});
