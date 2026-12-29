import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { URL, pathToFileURL } from 'node:url';
import { buildApp } from '../dist/app.js';
import { connectDatabase, migrate } from '../dist/database.js';
import { dispatchCommand } from '../dist/dispatch-command.js';
import { checkServicePrivileges } from '../dist/service-binding.js';
import { runAction } from '../dist/services/actions/index.js';
import { fixtureProvider, key, seed } from './action-fixture.mjs';

// The previous artifact is executable code. Use a trusted, separately built checkout.
assert.equal(process.argv.length, 3, 'Supply the previous apps/api/dist directory');
const previous = realpathSync(process.argv[2]);
assert.notEqual(previous, realpathSync(new URL('../dist/', import.meta.url)));
const load = (file) => import(pathToFileURL(join(previous, file)).href);
const input = process.env.TEST_DATABASE_URL;
assert.ok(input && URL.canParse(input), 'Expected disposable PostgreSQL');
const url = new URL(input);
assert.ok(
  ['postgres:', 'postgresql:'].includes(url.protocol) &&
    url.hostname === '127.0.0.1' &&
    !url.search &&
    !url.hash,
  'Use loopback PostgreSQL',
);
const tenants = [
  { name: 'completed', repo: 'fixture/completed', installation: 11 },
  { name: 'uncertain', repo: 'fixture/uncertain', installation: 22 },
  { name: 'revoked', repo: 'fixture/revoked', installation: 33 },
];
const provider = fixtureProvider(tenants, { loseResponseFor: tenants[1] });
globalThis.fetch = provider.fetch;
Object.assign(process.env, {
  ONLEASH_GITHUB_APP_ID: '123',
  ONLEASH_GITHUB_PRIVATE_KEY: key('rsa'),
  ONLEASH_ACTIONS_ENABLED: 'true',
  ONLEASH_CAPACITY_PERCENT: '0',
});
const suffix = randomUUID().replaceAll('-', '');
const schema = 'rollback_' + suffix;
const admin = connectDatabase(url.href, schema);
const roles = { api: 'api_' + suffix, worker: 'worker_' + suffix };
const passwords = { api: randomBytes(32).toString('hex'), worker: randomBytes(32).toString('hex') };
const settings = {
  signingKey: key('ed25519'),
  setupSecret: randomBytes(32).toString('hex'),
  publicUrl: 'http://127.0.0.1',
};
let created = false;

async function provision() {
  await admin.begin(async (tx) => {
    await tx`CREATE SCHEMA ${tx(schema)}`;
    for (const role of ['api', 'worker']) {
      // Both interpolated values are generated locally from hex, never supplied by a caller.
      await tx.unsafe(`CREATE ROLE ${roles[role]} LOGIN NOINHERIT PASSWORD '${passwords[role]}'`);
    }
  });
  created = true;
  await migrate(admin);
  const grants = readFileSync(
    new URL('../../../scripts/staging-grants.sql', import.meta.url),
    'utf8',
  )
    .replaceAll('onleash_api', roles.api)
    .replaceAll('onleash_worker', roles.worker)
    .replace(/\bleash\b/g, schema);
  await admin.begin(async (tx) => {
    await tx.unsafe(grants);
  });
}

async function exercise(build, db, checkPrivileges, work) {
  function login(role) {
    const endpoint = new URL(url);
    endpoint.username = roles[role];
    endpoint.password = passwords[role];
    return db.connectDatabase(endpoint.href, schema);
  }
  const api = login('api'),
    worker = login('worker');
  let app;
  try {
    for (const [role, pool] of Object.entries({ api, worker })) {
      await db.assertMigrationReady(pool, globalThis.AbortSignal.timeout(5000));
      await pool.begin('read only', (tx) => checkPrivileges(tx, role));
    }
    app = build({ ...settings, sql: api });
    const request = async (token, path, expected, payload) => {
      const response = await app.inject({
        method: payload ? 'POST' : 'GET',
        url: '/v1/platform/actions' + path,
        headers: { authorization: 'Bearer ' + token, 'idempotency-key': randomUUID() },
        payload,
      });
      assert.equal(
        response.statusCode,
        expected,
        'Unexpected action response: ' + response.statusCode,
      );
      return response.json();
    };
    return await work(request, worker);
  } finally {
    await app?.close();
    await Promise.all([api.end(), worker.end()]);
  }
}

try {
  await provision();
  const [first, second, revoked] = await Promise.all(tenants.map((t) => seed(admin, t)));
  await admin`UPDATE platform_connections SET revoked_at=now() WHERE id=${revoked.connection}`;
  const checkRevocation = (request) =>
    request(revoked.credential, '', 403, { ...revoked.proposal, action: 'github:repo' });
  const { completed, uncertain, queued } = await exercise(
    buildApp,
    await import('../dist/database.js'),
    checkServicePrivileges,
    async (request, worker) => {
      await checkRevocation(request);
      async function publish(fixture) {
        const proposal = await request(fixture.credential, '', 202, {
          ...fixture.proposal,
          action: 'github:comment',
          issue: 1,
          body: 'Rollback fixture',
        });
        await request(fixture.session, '/' + proposal.id + '/decision', 200, {
          decision: 'approve',
          digest: proposal.digest,
        });
        assert.equal(await runAction(worker), true);
        return request(fixture.credential, '/' + proposal.id, 200);
      }
      const completed = await publish(first);
      assert.equal(completed.state, 'verified');
      const uncertain = await publish(second);
      assert.equal(uncertain.state, 'unknown');
      const queued = await request(first.credential, '', 202, {
        ...first.proposal,
        action: 'github:repo',
      });
      assert.equal(queued.state, 'approved');
      return { completed, uncertain, queued };
    },
  );
  const stop = await dispatchCommand(admin, ['stop', 'global']);
  const start = performance.now();
  const old = await load('app.js');
  const oldWorker = await load('services/actions/index.js');
  const oldOperator = await load('dispatch-command.js');
  const privileges = await load('service-binding.js');
  await exercise(
    old.buildApp,
    await load('database.js'),
    privileges.checkServicePrivileges,
    async (request, worker) => {
      const status = (tenant, action) => request(tenant.credential, '/' + action.id, 200);
      assert.deepEqual(await status(first, completed), completed);
      assert.deepEqual(await status(second, uncertain), uncertain);
      await request(second.credential, '/' + completed.id, 404);
      const resume = () =>
        oldOperator.dispatchCommand(admin, ['resume', 'global', stop.id, '--reviewed']);
      await assert.rejects(resume, /uncertain writes/);
      assert.equal(await oldWorker.runAction(worker), true);
      const resolved = await status(second, uncertain);
      assert.equal(resolved.state, 'verified');
      assert.equal(resolved.receipt.id, second.tenant.installation);
      assert.equal(await oldWorker.runAction(worker), false);
      assert.equal((await status(first, queued)).state, 'approved');
      assert.equal((await resume()).blocked, false);
      await checkRevocation(request);
      assert.equal(await oldWorker.runAction(worker), true);
      assert.equal((await status(first, queued)).state, 'verified');
      assert.equal(await oldWorker.runAction(worker), false);
      assert.equal(provider.publications, 2);
      assert.equal(provider.comments.size, 2);
      assert.ok(provider.calls.every(({ tenant }) => tenant !== revoked.tenant));
      const after = await status(first, completed);
      assert.equal(after.digest, completed.digest);
      assert.deepEqual(after.receipt, completed.receipt);
      const usage = await admin`SELECT id,used_calls FROM platform_connections`;
      assert.deepEqual(
        new Map(usage.map((row) => [row.id, row.used_calls])),
        new Map([
          [first.connection, 2],
          [second.connection, 1],
          [revoked.connection, 0],
        ]),
      );
      const rows = await admin`SELECT a.id FROM platform_actions a
      JOIN platform_action_receipts r ON r.action_id=a.id
      JOIN platform_execution_usage u ON u.operation_id=a.id AND u.organization_id=a.organization_id
      WHERE a.state='verified'`;
      assert.equal(rows.length, 3);
      assert.deepEqual(
        new Set(rows.map((r) => r.id)),
        new Set([completed.id, uncertain.id, queued.id]),
      );
      process.stdout.write(
        JSON.stringify({
          rollbackMs: Math.round(performance.now() - start),
          publications: provider.publications,
          verified: rows.length,
        }) + '\n',
      );
    },
  );
} finally {
  try {
    if (created)
      await admin.begin(async (tx) => {
        await tx`DROP SCHEMA ${tx(schema)} CASCADE`;
        await tx`DROP ROLE ${tx(roles.api)}, ${tx(roles.worker)}`;
      });
  } finally {
    await admin.end();
  }
}
