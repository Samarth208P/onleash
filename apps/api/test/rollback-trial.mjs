import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { URL, pathToFileURL } from 'node:url';
import { createDispatchMonitor } from '../../../scripts/dispatch-alerts.mjs';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { restrictedFixture } from './restricted-fixture.mjs';
import { dispatchCommand } from '../dist/dispatch-command.js';
import { checkServicePrivileges } from '../dist/service-binding.js';
import { runAction } from '../dist/services/actions/index.js';
import { fixtureProvider, key, seed } from './action-fixture.mjs';

// The previous artifact is executable code. Use a trusted, separately built checkout.
const rehearse = process.argv[3] === '--rehearse';
assert.equal(
  process.argv.length,
  rehearse ? 4 : 3,
  'Supply previous apps/api/dist and optional --rehearse',
);
const previous = realpathSync(process.argv[2]);
assert.notEqual(previous, realpathSync(new URL('../dist/', import.meta.url)));
const load = (file) => import(pathToFileURL(join(previous, file)).href);
const { admin, schema, endpoint, provision, close } = restrictedFixture(
  process.env.TEST_DATABASE_URL,
);
const tenants = [
  { name: 'completed', repo: 'fixture/completed', installation: 11 },
  { name: 'uncertain', repo: 'fixture/uncertain', installation: 22 },
  { name: 'revoked', repo: 'fixture/revoked', installation: 33 },
];
const provider = fixtureProvider(tenants, { loseResponseFor: tenants[1] });
const localFetch = globalThis.fetch;
globalThis.fetch = provider.fetch;
Object.assign(process.env, {
  ONLEASH_GITHUB_APP_ID: '123',
  ONLEASH_GITHUB_PRIVATE_KEY: key('rsa'),
  ONLEASH_ACTIONS_ENABLED: 'true',
  ONLEASH_CAPACITY_PERCENT: '0',
});
const settings = {
  signingKey: key('ed25519'),
  setupSecret: randomBytes(32).toString('hex'),
  publicUrl: 'http://127.0.0.1',
};

// Exercise the real queue clock and alert transitions without notifying anyone.
function watchQueue() {
  const query = readFileSync(
    new URL('../../../scripts/dispatch-status.sql', import.meta.url),
    'utf8',
  );
  const started = performance.now();
  const events = [];
  const poll = createDispatchMonitor(
    'https://alerts.invalid/',
    async () => (await admin.unsafe(query))[0].status,
    async (_, request) => {
      events.push({
        status: JSON.parse(request.body).status,
        elapsedMs: Math.round(performance.now() - started),
      });
      return { ok: true };
    },
    (message) => assert.fail(message),
  );
  return {
    async waitForWarning() {
      while (!events.length && performance.now() - started < 45000) {
        await poll();
        if (!events.length) await delay(500);
      }
      assert.deepEqual(
        events.map((e) => e.status),
        ['warning'],
      );
      return events[0].elapsedMs;
    },
    async verifyRecovery() {
      await poll();
      assert.deepEqual(
        events.map((e) => e.status),
        ['warning', 'healthy'],
      );
      return events[1].elapsedMs - events[0].elapsedMs;
    },
  };
}

const timings = {};
let origin;
async function exercise(dist, db, checkPrivileges, work) {
  const worker = db.connectDatabase(endpoint('worker'), schema);
  const started = performance.now();
  const api = fork(new URL('./rollback-api.mjs', import.meta.url), [], {
    env: {
      LEASH_EXTERNAL_WORKER: 'true',
      ONLEASH_GITHUB_APP_ID: '123',
      ONLEASH_ACTIONS_ENABLED: 'true',
      ONLEASH_CAPACITY_PERCENT: '0',
    },
    execArgv: [],
  });
  const exited = once(api, 'exit');
  try {
    const ready = once(api, 'message', { signal: globalThis.AbortSignal.timeout(15000) });
    api.send({
      dist,
      endpoint: endpoint('api'),
      schema,
      settings,
      port: origin ? Number(new URL(origin).port) : 0,
    });
    const [bound] = await Promise.race([ready, exited]);
    assert.match(bound, /^http:\/\/127\.0\.0\.1:\d+$/);
    if (origin) {
      assert.equal(bound, origin);
      timings.previousStartupMs = Math.round(performance.now() - started);
    } else {
      origin = bound;
      timings.candidateStartupMs = Math.round(performance.now() - started);
    }
    await db.assertMigrationReady(worker, globalThis.AbortSignal.timeout(5000));
    await worker.begin('read only', (tx) => checkPrivileges(tx, 'worker'));
    const request = async (token, path, expected, payload) => {
      const response = await localFetch(origin + '/v1/platform/actions' + path, {
        method: payload ? 'POST' : 'GET',
        redirect: 'error',
        signal: globalThis.AbortSignal.timeout(5000),
        headers: {
          authorization: 'Bearer ' + token,
          'idempotency-key': randomUUID(),
          ...(payload && { 'content-type': 'application/json' }),
          connection: 'close',
        },
        body: JSON.stringify(payload),
      });
      assert.equal(response.status, expected, 'Unexpected action response: ' + response.status);
      return response.json();
    };
    return await work(request, worker);
  } finally {
    if (api.connected) api.disconnect();
    const timeout = globalThis.setTimeout(() => api.kill(), 5000);
    try {
      const [code] = await exited;
      assert.equal(code, 0, 'Rollback API did not exit cleanly');
    } finally {
      globalThis.clearTimeout(timeout);
      await worker.end();
    }
  }
}

try {
  await provision();
  const [first, second, revoked] = await Promise.all(tenants.map((t) => seed(admin, t)));
  await admin`UPDATE platform_connections SET revoked_at=now() WHERE id=${revoked.connection}`;
  let monitor, stop, start;
  const canaryStart = performance.now();
  const checkRevocation = (request) =>
    request(revoked.credential, '', 403, { ...revoked.proposal, action: 'github:repo' });
  const { completed, uncertain, queued } = await exercise(
    realpathSync(new URL('../dist/', import.meta.url)),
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
      timings.canaryMs = Math.round(performance.now() - canaryStart);
      const uncertain = await publish(second);
      assert.equal(uncertain.state, 'unknown');
      const queued = await request(first.credential, '', 202, {
        ...first.proposal,
        action: 'github:repo',
      });
      assert.equal(queued.state, 'approved');
      monitor = rehearse ? watchQueue() : undefined;
      if (monitor) timings.warningMs = await monitor.waitForWarning();
      const stopStart = performance.now();
      stop = await dispatchCommand(admin, ['stop', 'global']);
      start = performance.now();
      timings.stopMs = Math.round(start - stopStart);
      return { completed, uncertain, queued };
    },
  );
  const oldWorker = await load('services/actions/index.js');
  const oldOperator = await load('dispatch-command.js');
  const privileges = await load('service-binding.js');
  await exercise(
    previous,
    await load('database.js'),
    privileges.checkServicePrivileges,
    async (request, worker) => {
      const status = (tenant, action) => request(tenant.credential, '/' + action.id, 200);
      assert.deepEqual(await status(first, completed), completed);
      timings.switchMs = Math.round(performance.now() - start);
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
      if (monitor) timings.warningToHealthyMs = await monitor.verifyRecovery();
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
          ...timings,
          rollbackMs: Math.round(performance.now() - start),
          publications: provider.publications,
          verified: rows.length,
        }) + '\n',
      );
    },
  );
} finally {
  await close();
}
