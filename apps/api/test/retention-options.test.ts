import { expect, it, vi } from 'vitest';
import { pruneExpired, type Database } from '../src/database.js';
import { retentionOptions } from '../src/retention-options.js';

it('defaults to a bounded preview and requires explicit clearance', () => {
  expect(retentionOptions({}, 'Workspace')).toEqual({ apply: false, batch: 100 });
  expect(retentionOptions({ mode: 'apply', hold: false, batch: 500 }, 'Account')).toEqual({
    apply: true,
    batch: 500,
  });
  for (const hold of [undefined, true, null, 0, 'false']) {
    expect(() => retentionOptions({ mode: 'apply', hold: hold as boolean }, 'Agent')).toThrow(
      'Agent hold',
    );
  }
  expect(() => retentionOptions({ mode: 'purge' as 'apply', hold: false }, 'Workspace')).toThrow(
    'mode',
  );
});

it('rejects malformed cleanup limits before issuing SQL', async () => {
  const sql = vi.fn();
  for (const batch of [null, 0, -1, 1.5, Number.NaN, Infinity, '1', 1001]) {
    expect(() => retentionOptions({ batch: batch as number }, 'Workspace')).toThrow('batch');
    await expect(pruneExpired(sql as unknown as Database, batch as number)).rejects.toThrow(
      'batch',
    );
  }
  expect(sql).not.toHaveBeenCalled();
});
