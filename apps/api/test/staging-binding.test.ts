import { expect, it } from 'vitest';
import { stagingEndpoint } from '../src/staging-binding.js';
import { sha256 } from '../src/database.js';

const endpoint = 'postgres://onleash_api:example@fixture.neon.tech/neondb';
const expected = sha256('fixture.neon.tech:5432/neondb');

it('pins the direct staging database independently of the login', () => {
  expect(stagingEndpoint(endpoint)).toBe(expected);
  expect(stagingEndpoint(endpoint.replace('onleash_api', 'onleash_worker'))).toBe(expected);
  expect(stagingEndpoint(endpoint.replace('fixture.', 'other.'))).not.toBe(expected);
});

it('rejects ambiguous staging targets without including input in errors', () => {
  for (const value of [
    'example',
    endpoint.replace('fixture.', 'fixture-pooler.'),
    endpoint.replace('neon.tech', 'neon.tech.invalid'),
    endpoint.replace('/neondb', '/other'),
    endpoint.replace('postgres:', 'http:'),
    endpoint + '?host=other.neon.tech',
  ]) {
    expect(() => stagingEndpoint(value)).toThrow(/^Invalid staging endpoint$/);
  }
});
