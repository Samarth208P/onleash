import { expect, it } from 'vitest';
import { capacity, registrationOpen } from '../src/capacity.js';

it('keeps hosted registration closed until explicitly opened', () => {
  expect(registrationOpen({})).toBe(true);
  for (const key of ['VERCEL', 'NETLIFY', 'ONLEASH_DATABASE_FINGERPRINT']) {
    const hosted = { [key]: '1' };
    expect(registrationOpen(hosted)).toBe(false);
    expect(registrationOpen({ ...hosted, ONLEASH_REGISTRATION_OPEN: 'true' })).toBe(true);
  }
  for (const value of ['', 'false', '1', 'True', 'true '])
    expect(registrationOpen({ ONLEASH_REGISTRATION_OPEN: value })).toBe(false);
});
it.each([
  ['', 'unmeasured'],
  [' 49.9 ', 'normal'],
  ['50', 'review'],
  ['74.9', 'review'],
  ['75', 'reduced'],
  ['89.9', 'reduced'],
  ['90', 'limited'],
  ['120', 'limited'],
  ['-1', 'limited'],
  ['NaN', 'limited'],
  ['75%', 'limited'],
])('interprets capacity %s as %s', (input, state) => {
  expect(capacity(input)).toBe(state);
});
