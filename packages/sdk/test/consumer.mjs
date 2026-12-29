import assert from 'node:assert/strict';
import { integration, matchesCommentReceipt } from '@leash/sdk';

const connection_id = '323b111e-262a-4f5c-9a2f-3097d9e3368d';
const access_token = 'x'.repeat(43);
const client = integration('https://example.org', 'fixture').connect({
  connection_id,
  access_token,
});
let calls = 0;
globalThis.fetch = async (url, options) => {
  calls++;
  assert.equal(url, 'https://example.org/v1/platform/actions');
  assert.equal(options.headers.authorization, 'Bearer fixture');
  assert.equal(options.headers['idempotency-key'], 'packed-test');
  assert.deepEqual(JSON.parse(options.body), {
    connection_id,
    access_token,
    action: 'github:repo',
    repo: 'example/project',
  });
  return globalThis.Response.json({
    id: '323b111e-262a-4f5c-9a2f-3097d9e3368e',
    connection_id,
    state: 'approved',
    digest: 'a'.repeat(64),
    expires_at: '2030-01-01T00:00:00Z',
    receipt: null,
  });
};
const input = { action: 'github:repo', repo: 'example/project' };
const approved = await client.propose(input, 'packed-test');
assert.equal(approved.state, 'approved');
const expected = {
  ...approved,
  proposal: { action: 'github:comment', repo: 'example/project', issue: 1, body: 'Fixture' },
  appId: 123,
};
assert.equal(matchesCommentReceipt(expected, approved, null), false);
await assert.rejects(client.propose({ ...input, repo: '../project' }, 'packed-test'));
assert.equal(calls, 1);
