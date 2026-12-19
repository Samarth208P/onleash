import test from 'node:test';
import assert from 'node:assert/strict';
import { requestSummary } from './request-summary.mjs';
test('separates probe traffic, server errors, denials and malformed lines', () => {
  const row = (statusCode, latencyMs, operation = 'GET /private') =>
    JSON.stringify({ msg: 'Request completed', statusCode, latencyMs, operation, token: 'CANARY' });
  const input = [
    row(403, 7),
    row(200, 2),
    row(503, 27),
    row(200, 0),
    row(503, 500, 'GET /ready'),
    row(200, 100, 'GET /health'),
    'CANARY malformed',
    row(200, -1),
    'null',
    row(999, 200),
  ].join('\n');
  assert.deepEqual(requestSummary(input), {
    requests: 4,
    errors: 1,
    rejected: 1,
    ignored: 4,
    p50_ms: 2,
    p95_ms: 27,
  });
  assert.deepEqual(requestSummary(''), {
    requests: 0,
    errors: 0,
    rejected: 0,
    ignored: 0,
    p50_ms: null,
    p95_ms: null,
  });
});
