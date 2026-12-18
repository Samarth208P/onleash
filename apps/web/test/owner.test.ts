import { isEvidencePath } from '../src/features/agents/evidence-path';
import { canPair } from '../src/features/agents/owner';
import { expect, test, vi } from 'vitest';
import {
  rotationPayload,
  sample,
  decide,
  status,
  exportActivity,
  exportPeriod,
  exportRequest,
  ExportRateLimit,
  metricsPath,
} from '../src/features/agents/owner';

test('export retries a throttled page only once and releases the timer on cancellation', async () => {
  vi.useFakeTimers();
  try {
    const waiting = vi.fn();
    const controller = new AbortController();
    const limited = new ExportRateLimit('limited');
    const request = vi.fn().mockRejectedValueOnce(limited).mockResolvedValue('page');
    const pending = exportRequest(request, controller.signal, waiting);
    await vi.advanceTimersByTimeAsync(60000);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toBe('page');
    expect(waiting.mock.calls).toEqual([[true], [false]]);
    const blocked = vi.fn().mockRejectedValue(limited);
    const exhausted = expect(exportRequest(blocked, controller.signal, waiting)).rejects.toBe(
      limited,
    );
    await vi.advanceTimersByTimeAsync(61000);
    await exhausted;
    expect(blocked).toHaveBeenCalledTimes(2);
    const cancelled = expect(
      exportRequest(blocked, controller.signal, waiting),
    ).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(1);
    controller.abort();
    await cancelled;
    expect(vi.getTimerCount()).toBe(0);
    expect(blocked).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});

test('rotation binds old and replacement signatures and refuses pasted secrets or stale challenges', () => {
  const fields = new FormData();
  fields.set('public_key', '-----BEGIN PRIVATE KEY-----');
  expect(() => rotationPayload(fields, null, 100)).toThrow();
  fields.set('public_key', '-----BEGIN PUBLIC KEY-----\nabc\n-----END PUBLIC KEY-----');
  expect(rotationPayload(fields, null, 100)).toEqual({ public_key: fields.get('public_key') });
  fields.set('signature', 'b'.repeat(86));
  fields.set('previous_signature', 'a'.repeat(86));
  const proof = {
    challenge_id: 'proof',
    expires_at: new Date(200).toISOString(),
    message: 'sign me',
  };
  expect(rotationPayload(fields, proof, 100)).toEqual({
    challenge_id: 'proof',
    signature: 'b'.repeat(86),
    previous_signature: 'a'.repeat(86),
  });
  expect(() => rotationPayload(fields, proof, 200)).toThrow();
});
test('MCP setup only appears for active supported GitHub grants', () => {
  const grant = { active: true, resource: 'github:acme/docs', permissions: ['github:comment'] };
  expect(canPair(grant)).toBe(true);
  expect(canPair({ ...grant, active: false })).toBe(false);
  expect(canPair({ ...grant, permissions: ['tasks:read'] })).toBe(false);
  expect(canPair({ ...grant, resource: 'tasks:docs' })).toBe(false);
});
test('approval expires at five minutes even without a timer tick', () => {
  expect(status(sample(1000), 300999)).toBe('pending');
  expect(decide(sample(1000), 'approve', 301000).state).toBe('expired');
});
test('rejection and revocation prevent approval, revocation preserves completed work', () => {
  const pending = sample(0);
  expect(decide(decide(pending, 'reject', 1), 'approve', 2).state).toBe('rejected');
  expect(decide(decide(pending, 'revoke', 1), 'approve', 2).state).toBe('cancelled');
  const result = decide(decide(pending, 'approve', 1), 'revoke', 2);
  expect(result.state).toBe('verified');
  expect(result.revoked).toBe(true);
});
test('activity exports allowlist fields and neutralize spreadsheet formulas', () => {
  const row = {
    id: '1',
    action: '=SUM(1)',
    allowed: true,
    created_at: '2026-12-01',
    resource: 'private',
    reason: 'secret',
    connection_id: 'abc',
  };
  expect(JSON.parse(exportActivity([row], 'json'))).toEqual([
    { id: '1', action: '=SUM(1)', allowed: true, created_at: '2026-12-01' },
  ]);
  const csv = exportActivity([row], 'csv');
  expect(csv).toContain("'=SUM(1)");
  expect(csv).not.toMatch(/private|secret|abc/);
});
test('period downloads follow fixed bounds and reject partial or duplicate results', async () => {
  const period = {
    from: '2026-12-01T00:00:00.000Z',
    to: '2026-12-02T00:00:00.000Z',
    allowed: 1,
    denied: 1,
  };
  const row = {
    id: '1',
    action: '\tvalue',
    created_at: period.from,
    allowed: true,
    reason: 'private',
    resource: 'private',
    connection_id: 'private',
  };
  const last = { ...row, id: '2', allowed: false };
  const path = '/agents/id/export?from=' + period.from + '&to=' + period.to;
  const counts: number[] = [];
  const progress = (n: number) => {
    counts.push(n);
  };
  for (const format of ['csv', 'json'] as const) {
    const paths: string[] = [];
    const parts = await exportPeriod(
      '/agents/id',
      period,
      format,
      async (url) => {
        paths.push(url);
        return url === path
          ? { items: [row], next_cursor: '1' }
          : { items: [last], next_cursor: null };
      },
      progress,
    );
    expect(paths).toEqual([path, path + '&cursor=1']);
    const data = parts.join('');
    expect(data).not.toContain('private');
    if (format === 'csv') {
      expect(data).toEqual(exportActivity([row, last], format));
      expect(data).toContain("'\tvalue");
    } else expect(JSON.parse(data)).toEqual(JSON.parse(exportActivity([row, last], format)));
  }
  expect(counts).toEqual([1, 2, 1, 2]);
  for (const boundary of ['2', '3']) {
    const file = exportPeriod(
      '/agents/id',
      period,
      'json',
      async (url) => {
        expect(url).toBe(path + '&cursor=0');
        return { items: [row, last], next_cursor: '2' };
      },
      progress,
      { after: '0', last: boundary },
    );
    if (boundary === '2') expect(JSON.parse((await file).join(''))).toHaveLength(2);
    else await expect(file).rejects.toThrow('History changed');
  }
  for (const items of [
    [{ ...row, created_at: period.to }, last],
    [row],
    [row, row],
    [last, { ...last, id: '3' }],
  ]) {
    await expect(
      exportPeriod(
        '/agents/id',
        period,
        'json',
        async () => ({ items, next_cursor: null }),
        progress,
      ),
    ).rejects.toThrow('History changed');
  }
});
test('evidence paths accept ordered UTC bounds without allowing duplicate fields or extra segments', () => {
  const root = '/agents/12345678-1234-4234-8234-123456789abc';
  const range = '?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00.000Z';
  for (const route of ['metrics', 'activity', 'export']) {
    const path = root + '/' + route + range;
    expect(isEvidencePath(path)).toBe(true);
    expect(isEvidencePath(path + '&from=2026-10-01T00:00:00Z')).toBe(false);
    expect(isEvidencePath(path + '&extra=x')).toBe(false);
  }
  expect(isEvidencePath(root + '/export')).toBe(false);
  expect(isEvidencePath(root + '/metrics?days=30')).toBe(true);
  expect(isEvidencePath(root + '/../me')).toBe(false);
});
test('custom metric windows cover the entire last day UTC and reject inverted dates', () => {
  expect(metricsPath('id', '2026-11-30', '2026-12-01')).toBe(
    '/agents/id/metrics?from=2026-11-30T00:00:00.000Z&to=2026-12-02T00:00:00.000Z',
  );
  expect(() => metricsPath('id', '2026-12-02', '2026-12-01')).toThrow();
});
