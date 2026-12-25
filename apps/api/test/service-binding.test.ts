import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { neonEndpointFingerprint } from '../src/service-binding.js';
import { sha256 } from '../src/database.js';

const endpoint = 'postgres://onleash_api:example@fixture.neon.tech/neondb';
const expected = sha256('fixture.neon.tech:5432/neondb');

it('prints only the fingerprint and fails closed on ambiguous or invalid service inputs', () => {
  const script = fileURLToPath(new URL('../src/verify-binding.ts', import.meta.url));
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['--import', 'tsx', script, ...args], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        DATABASE_URL_UNPOOLED: endpoint,
        DATABASE_URL: endpoint,
        DATABASE_SCHEMA: 'leash',
        ONLEASH_ACTIONS_ENABLED: 'false',
      },
      timeout: 5000,
    });
  const result = run('fingerprint');
  expect(result.status).toBe(0);
  expect(result.stdout.trim()).toBe(expected);
  for (const args of [
    ['api', expected],
    ['worker'],
    ['fingerprint', endpoint],
    ['unknown', endpoint],
  ]) {
    const rejected = run(...args);
    expect(rejected.status).toBe(1);
    expect(rejected.stdout).toBe('');
    expect(rejected.stderr).toContain('Database binding check failed');
    expect(rejected.stderr).not.toContain('example');
  }
}, 20000);

it('pins the direct staging database independently of the login', () => {
  expect(neonEndpointFingerprint(endpoint)).toBe(expected);
  expect(neonEndpointFingerprint(endpoint.replace('onleash_api', 'onleash_worker'))).toBe(expected);
  expect(neonEndpointFingerprint(endpoint.replace('fixture.', 'other.'))).not.toBe(expected);
});

it('rejects ambiguous staging targets without including input in errors', () => {
  for (const value of [
    'example',
    endpoint.replace('fixture.', 'fixture-pooler.'),
    endpoint.replace('neon.tech', 'neon.tech.invalid'),
    endpoint.replace('/neondb', '/other'),
    endpoint.replace('postgres:', 'http:'),
    endpoint + '?host=other.neon.tech',
    endpoint + '?sslmode=disable',
    endpoint + '?sslmode=require&sslmode=disable',
    endpoint + '?channel_binding=disable',
  ]) {
    expect(() => neonEndpointFingerprint(value)).toThrow(/^Invalid Neon endpoint$/);
  }
});

it('accepts provider TLS options without changing the direct target', () => {
  expect(neonEndpointFingerprint(endpoint + '?sslmode=require&channel_binding=require')).toBe(
    expected,
  );
});
