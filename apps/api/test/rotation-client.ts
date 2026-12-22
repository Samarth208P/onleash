// Independent client. No application code, database access or SDK imports.
import assert from 'node:assert/strict';
import { randomUUID, webcrypto } from 'node:crypto';

const { subtle } = webcrypto;
async function digest(text: string) {
  return Buffer.from(await subtle.digest('SHA-256', Buffer.from(text))).toString('hex');
}
async function identity() {
  const pair = await subtle.generateKey('Ed25519', false, ['sign', 'verify']);
  assert('publicKey' in pair);
  const spki = Buffer.from(await subtle.exportKey('spki', pair.publicKey)).toString('base64');
  const pem = [
    '-----BEGIN PUBLIC KEY-----',
    ...spki.match(/.{1,64}/g)!,
    '-----END PUBLIC KEY-----',
    '',
  ].join('\n');
  return {
    pem,
    async sign(message: string) {
      return Buffer.from(
        await subtle.sign('Ed25519', pair.privateKey, Buffer.from(message)),
      ).toString('base64url');
    },
  };
}
type Version = { id: string; public_key: string; valid_from: string; retired_at: string | null };

type Challenge = { challenge_id: string; message: string; expires_at: string };
type Agent = { id: string; public_key: string; fingerprint: string; keys: Version[] };

export async function trialRotation(
  address: string,
  ownerToken: string,
  subject: string,
  workspaceKey: string,
  firstEvent: string,
  nextEvent: string,
) {
  assert.equal(new URL(address).hostname, '127.0.0.1');
  async function call<T = unknown>(
    path: string,
    input?: object,
    expected = 200,
    workspace = false,
  ) {
    const response = await fetch(address + '/v1/platform' + path, {
      headers: {
        authorization: 'Bearer ' + (workspace ? workspaceKey : ownerToken),
        ...(input ? { 'content-type': 'application/json' } : {}),
        ...(workspace ? { 'idempotency-key': randomUUID() } : {}),
      },
      ...(input ? { method: 'POST', body: JSON.stringify(input) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    assert.equal(response.status, expected, path);
    return (await response.json()) as T;
  }
  const old = await identity(),
    next = await identity();
  const input = {
    name: 'Trial',
    description: 'Read only',
    endpoint: 'https://agent.example',
    public_key: old.pem,
  };
  const start = await call<Challenge>('/agents/challenge', input);
  assert.equal(
    start.message,
    [
      'Leash agent registration v1',
      'Audience: https://leash.example',
      'Owner: ' + subject,
      'Metadata SHA-256: ' + (await digest(JSON.stringify(input))),
      'Nonce: ' + start.challenge_id,
      'Expires: ' + start.expires_at,
    ].join('\n'),
  );
  const { id } = await call<{ id: string }>(
    '/agents',
    { challenge_id: start.challenge_id, signature: await old.sign(start.message) },
    201,
  );
  const path = '/agents/' + id;
  async function connect(event_id: string, consent: boolean) {
    const response = await call<{ connection_id: string }>(
      '/connections',
      { agent_id: id, event_id, role: 'Researcher', max_calls: 2, consent },
      consent ? 201 : 400,
    );
    if (!consent) return;
    const connection_id = response.connection_id;
    const { access_token } = await call<{ access_token: string }>(
      '/owner/connections/' + connection_id + '/token',
      {},
    );
    return { connection_id, access_token };
  }
  async function read(grant: object) {
    return (
      await call<{ allowed: boolean }>(
        '/authorize',
        { ...grant, action: 'tasks:read', resource: 'event:repo-research' },
        200,
        true,
      )
    ).allowed;
  }
  const original = (await connect(firstEvent, true))!;
  assert.equal(await read(original), true);
  const before = await call<Agent>(path);
  assert.equal(before.keys.length, 1);
  assert.equal(before.public_key, old.pem);
  const challenge = await call<Challenge>(path + '/keys/challenge', { public_key: next.pem });
  assert.equal(
    challenge.message,
    [
      'onleash external key change v1',
      'https://leash.example',
      subject,
      id,
      await digest(old.pem),
      await digest(next.pem),
      challenge.challenge_id,
      challenge.expires_at,
      'Revoke existing connections.',
    ].join('\n'),
  );
  const proof = {
    challenge_id: challenge.challenge_id,
    previous_signature: await old.sign(challenge.message),
    signature: await next.sign(challenge.message),
  };
  const rotate = path + '/keys/rotate';
  await call(rotate, { ...proof, signature: proof.previous_signature }, 403);
  await call(rotate, { ...proof, previous_signature: proof.signature }, 403);
  await call(rotate, proof);
  await call(rotate, proof, 403);
  const after = await call<Agent>(path);
  assert.equal(after.id, id);
  assert.equal(after.fingerprint, await digest(next.pem));
  const history: Version[] = after.keys;
  assert.equal(history.length, 2);
  const prior = history.find((row) => row.id === before.keys[0]!.id);
  const current = history.find((row) => row.retired_at === null);
  assert(prior && current && prior.retired_at);
  assert.equal(prior.public_key, old.pem);
  assert.equal(prior.valid_from, before.keys[0]!.valid_from);
  assert.equal(current.public_key, next.pem);
  assert.equal(prior.retired_at, current.valid_from);
  assert.equal(await read(original), false);
  await connect(nextEvent, false);
  const renewed = (await connect(nextEvent, true))!;
  assert.notEqual(renewed.connection_id, original.connection_id);
  assert.equal(await read(renewed), true);
  assert.equal(await read(original), false);
}
