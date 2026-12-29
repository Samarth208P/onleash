import { expect, it, vi } from 'vitest';
import { sourceHeader, vercelIngress } from '../src/ingress.js';

const config = { VERCEL: '1', LEASH_WEB_INGRESS_SECRET: 'a'.repeat(64) };

it('keeps forwarding disabled by default and requires an explicit Vercel binding', () => {
  expect(vercelIngress({ VERCEL: '1' })).toBeUndefined();
  expect(() => vercelIngress({ ...config, VERCEL: '0' })).toThrow('ingress secret');
  expect(() => vercelIngress({ ...config, LEASH_WEB_INGRESS_SECRET: 'short' })).toThrow(
    'ingress secret',
  );
  const ingress = vercelIngress(config)!;
  for (const ip of [null, 'unknown', '192.0.2.2, 192.0.2.3', 'fe80::1%eth0'])
    expect(() => ingress.forward(ip, 'GET', '/')).toThrow('request source');
});

it('limits forwarded proofs to their route, method, environment and short lifetime', () => {
  vi.useFakeTimers();
  try {
    const ingress = vercelIngress(config)!;
    const peer = '192.0.2.1',
      ip = '192.0.2.2';
    const path = '/v1/platform/auth/challenge';
    const proof = ingress.forward(ip, 'POST', path)[sourceHeader];
    const direct = ingress.resolve(peer, undefined, 'POST', path);
    const forwarded = ingress.resolve(peer, proof, 'POST', path);
    expect(forwarded).toBe(ingress.resolve(ip, undefined, 'POST', path));
    expect(forwarded).not.toBe(direct);
    expect(ingress.resolve(peer, proof, 'GET', path)).toBe(direct);
    expect(ingress.resolve(peer, proof, 'POST', '/other')).toBe(direct);
    const foreign = vercelIngress({ ...config, LEASH_WEB_INGRESS_SECRET: 'b'.repeat(64) })!;
    expect(
      ingress.resolve(peer, foreign.forward(ip, 'POST', path)[sourceHeader], 'POST', path),
    ).toBe(direct);
    vi.advanceTimersByTime(30001);
    expect(ingress.resolve(peer, proof, 'POST', path)).toBe(direct);
  } finally {
    vi.useRealTimers();
  }
});
