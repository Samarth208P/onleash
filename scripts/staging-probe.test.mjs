import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProbe } from './staging-probe.mjs';

const env = {
  VERCEL_ENV: 'preview',
  VERCEL_PROJECT_ID: 'prj_fixture',
  STAGING_PROJECT_ID: 'prj_fixture',
  STAGING_PROBE_TOKEN: 'a'.repeat(64),
  STAGING_DATABASE_FINGERPRINT: 'b'.repeat(64),
  ONLEASH_ACTIONS_ENABLED: 'false',
};
const request = { method: 'POST', headers: { authorization: 'Bearer ' + env.STAGING_PROBE_TOKEN } };

async function run(handler, req = request) {
  const response = {
    writeHead(status, headers) {
      this.status = status;
      assert.equal(headers['cache-control'], 'no-store');
    },
    end(body) {
      this.body = JSON.parse(body);
    },
  };
  await handler(req, response);
  return [response.status, response.body];
}

test('the preview reports only the embedded role, revision and migration count', async () => {
  for (const role of ['api', 'worker']) {
    const handler = createProbe(
      role,
      'revision',
      async (service, fingerprint) => {
        assert.equal(service, role);
        assert.equal(fingerprint, env.STAGING_DATABASE_FINGERPRINT);
        return 42;
      },
      env,
    );
    assert.deepEqual(await run(handler), [200, { role, revision: 'revision', migrations: 42 }]);
  }
});

test('wrong deployment, credentials or service scope stop before any database work', async () => {
  let calls = 0;
  const probe = (changes) =>
    createProbe('api', 'revision', async () => ++calls, { ...env, ...changes });
  for (const changes of [
    { VERCEL_ENV: 'production' },
    { VERCEL_PROJECT_ID: 'prj_other' },
    { VERCEL_PROJECT_ID: '', STAGING_PROJECT_ID: '' },
    { STAGING_PROBE_TOKEN: '' },
  ])
    assert.deepEqual(await run(probe(changes)), [404, {}]);
  for (const req of [
    { ...request, method: 'GET' },
    { method: 'POST', headers: {} },
    { method: 'POST', headers: { authorization: 'Bearer ' + 'c'.repeat(64) } },
  ])
    assert.deepEqual(await run(probe({}), req), [404, {}]);
  for (const key of [
    'ONLEASH_ACTIONS_ENABLED',
    'LEASH_AGENT_SEED',
    'ONLEASH_GITHUB_PRIVATE_KEY',
    'LEASH_MIGRATION_DATABASE_URL',
    'DATABASE_URL_UNPOOLED',
    'STAGING_DATABASE_FINGERPRINT',
  ])
    assert.deepEqual(await run(probe({ [key]: 'invalid' })), [503, {}]);
  assert.equal(calls, 0);
});

test('database diagnostics stay private', async () => {
  const handler = createProbe(
    'worker',
    'revision',
    async () => {
      throw Error('private');
    },
    env,
  );
  assert.deepEqual(await run(handler), [503, {}]);
});
