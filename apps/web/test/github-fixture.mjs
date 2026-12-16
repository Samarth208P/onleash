/* global fetch, AbortSignal */
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import process from 'node:process';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { integration, OnleashError } from '../../../packages/sdk/dist/index.js';

const org = JSON.parse(readFileSync('.leash/fixture-org.json', 'utf8'));
const { owner } = JSON.parse(readFileSync('.leash/github-local.json', 'utf8'));
const repo = owner + '/onleash-local-fixture';
const origin = 'http://127.0.0.1:3002';
async function post(path, body, token) {
  const res = await fetch(origin + '/v1/platform/' + path, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: {
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw Error(path + ' failed with HTTP ' + res.status);
  return res.json();
}
const account = privateKeyToAccount(generatePrivateKey());
const challenge = await post('auth/challenge', { address: account.address });
const { token } = await post('auth/verify', {
  challenge_id: challenge.challenge_id,
  signature: await account.signMessage({ message: challenge.message }),
});
let connection;
try {
  const agent = await post('agents/managed', { name: 'Fixture reader' }, token);
  const event = await post(
    'events',
    {
      name: 'Local fixture',
      description: 'Read issue and reject a comment proposal',
      kind: 'task',
      resource: 'github:' + repo,
      expires_at: new Date(Date.now() + 900000).toISOString(),
      roles: [{ name: 'Reader', permissions: ['github:issue', 'github:comment'], max_calls: 2 }],
    },
    org.api_key,
  );
  connection = await post(
    'connections',
    { agent_id: agent.id, event_id: event.id, role: 'Reader', max_calls: 2, consent: true },
    token,
  );
  const { code } = await post(
    'owner/connections/' + connection.connection_id + '/mcp-pair',
    {},
    token,
  );
  const sdk = integration(origin);
  const client = sdk.connect(await sdk.exchangeLocal(code));
  const read = () => client.propose({ action: 'github:issue', repo, issue: 1 }, randomUUID());
  let action = await read();
  for (let i = 0; i < 45 && ['running', 'approved'].includes(action.state); i++) {
    await sleep(2000);
    action = await client.status(action.id);
  }
  assert.equal(action.state, 'verified');
  assert.equal(action.receipt?.url, 'https://github.com/' + repo + '/issues/1');
  const proposal = await client.propose(
    { action: 'github:comment', repo, issue: 1, body: 'Synthetic rejection check' },
    randomUUID(),
  );
  assert.equal(proposal.state, 'pending');
  await post('owner/actions/' + proposal.id + '/reject', { digest: proposal.digest }, token);
  const rejected = await client.status(proposal.id);
  assert.equal(rejected.state, 'rejected');
  assert.equal(rejected.receipt, null);
  await client.revoke();
  await assert.rejects(read, (e) => e instanceof OnleashError && e.status === 403);
  process.stdout.write(
    'Verified live issue receipt, rejected comment and denial after scoped token revocation.\n',
  );
} finally {
  if (connection)
    await post('owner/connections/' + connection.connection_id + '/revoke', {}, token);
  await post('auth/logout', {}, token);
}
