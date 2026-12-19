import { expect, it } from 'vitest';
import { capacity } from '../src/capacity.js';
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
