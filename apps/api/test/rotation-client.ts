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
  recordTime: () => Promise<number>,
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
  const job = {
    request_id: id,
    repo: 'example/docs',
    nonce: randomUUID(),
    expires_at: Date.now() + 60_000,
    operation: 'repo-summary-v1' as const,
    commit: 'a'.repeat(40),
  };
  const summary = {
    commit: job.commit,
    readme_sha256: await digest('Local trial'),
    heading: 'Trial',
    overview: 'A disposable local research result.',
  };
  const signature = await old.sign('Leash research proof v1\n' + JSON.stringify({ job, summary }));
  const observedAt = await recordTime();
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
  // Independently search the returned public keys by signature, then check
  // the witness time. Never accept the signing date from the agent itself.
  const issuers: Version[] = [];
  for (const version of history) {
    const spki = Buffer.from(version.public_key.split('\n').slice(1, -2).join(''), 'base64');
    const key = await subtle.importKey('spki', spki, 'Ed25519', false, ['verify']);
    const bytes = Buffer.from('Leash research proof v1\n' + JSON.stringify({ job, summary }));
    if (await subtle.verify('Ed25519', key, Buffer.from(signature, 'base64url'), bytes))
      issuers.push(version);
  }
  assert.deepEqual(issuers, [prior]);
  assert(Date.parse(prior.valid_from) <= observedAt && observedAt < Date.parse(prior.retired_at));
  const affected = (from: number, until: number) =>
    issuers
      .filter((version) => version.id === prior.id && from <= observedAt && observedAt < until)
      .map((version) => version.id);
  assert.deepEqual(affected(observedAt, Date.parse(prior.retired_at)), [prior.id]);
  assert.deepEqual(affected(observedAt - 1, observedAt), []);
  // Neither a previous credential nor the retired signer can authorize new work.
  const third = await identity();
  const later = await call<Challenge>(path + '/keys/challenge', { public_key: third.pem });
  await call(
    rotate,
    {
      challenge_id: later.challenge_id,
      previous_signature: await old.sign(later.message),
      signature: await third.sign(later.message),
    },
    403,
  );
  assert.equal((await call<Agent>(path)).public_key, next.pem);
  assert.equal(await read(original), false);
  await connect(nextEvent, false);
  const renewed = (await connect(nextEvent, true))!;
  assert.notEqual(renewed.connection_id, original.connection_id);
  assert.equal(await read(renewed), true);
  assert.equal(await read(original), false);
  return { job, receipt: { job, summary, signature }, observedAt, history, prior, current };
}
