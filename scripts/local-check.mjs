/* global fetch, AbortSignal, console */
import process from 'node:process';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const compose = (...args) =>
  execFileSync(
    'docker',
    ['compose', '-p', 'onleash-owner', '-f', 'compose.yaml', '-f', 'compose.local.yaml', ...args],
    { encoding: 'utf8', timeout: 15000 },
  );
const db = (statement) =>
  compose(
    'exec',
    '-T',
    'postgres',
    'psql',
    '-X',
    '-U',
    'leash',
    '-d',
    'leash',
    '-Atq',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    statement,
  );
const alerts = [];
const services = compose('ps', '--format', 'json')
  .trim()
  .split(/\r?\n/)
  .filter(Boolean)
  .flatMap((s) => JSON.parse(s));
for (const name of ['api', 'runtime', 'worker', 'web', 'postgres']) {
  if (!services.some((s) => s.Service === name && s.Health === 'healthy'))
    alerts.push(name + ' is not healthy');
}
const report = JSON.parse(db(readFileSync('scripts/queue-status.sql', 'utf8')));
if (report.actions.stalled)
  alerts.push('GitHub actions waiting at least 60 seconds after approval');
for (const q of report.queues) {
  if (q.needs_review > 0 || q.expired_leases > 0 || q.oldest_due_seconds >= 60)
    alerts.push(q.name + ' queue needs attention');
}
const privileges =
  db(`SELECT NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls OR rolreplication
 OR has_schema_privilege(rolname,'public','CREATE') OR has_table_privilege(rolname,'leash_migrations','INSERT,UPDATE,DELETE,TRUNCATE')
 OR has_table_privilege(rolname,'platform_agent_audit','UPDATE,DELETE,TRUNCATE')
 OR has_table_privilege(rolname,'platform_action_receipts','UPDATE,DELETE,TRUNCATE'))
 FROM pg_roles WHERE rolname='onleash_runtime'`).trim();
if (privileges !== 't') alerts.push('database role is missing or overprivileged');
const durations = [];
let errors = 0;
const load = process.argv.includes('--load');
await Promise.all(
  Array.from({ length: load ? 4 : 1 }, async () => {
    for (let run = 0; run < (load ? 15 : 1); run++) {
      const start = performance.now();
      try {
        const res = await fetch('http://127.0.0.1:3002/ready', {
          signal: AbortSignal.timeout(6000),
          redirect: 'error',
        });
        if (!res.ok || (await res.json()).status !== 'ready') errors++;
      } catch {
        errors++;
      }
      durations.push(Math.ceil(performance.now() - start));
    }
  }),
);
durations.sort((a, b) => a - b);
if (errors) alerts.push('Readiness failures');
const percentile = (p) => durations[Math.ceil(durations.length * p) - 1];
console.log(
  JSON.stringify(
    {
      report,
      requests: durations.length,
      errors,
      p50_ms: percentile(0.5),
      p95_ms: percentile(0.95),
      alerts,
    },
    null,
    2,
  ),
);
if (alerts.length) process.exitCode = 1;
