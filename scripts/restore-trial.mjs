import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import process from 'node:process';
import { setTimeout as wait } from 'node:timers/promises';

// Isolated synthetic data only. Never mount an existing volume or load a project .env.
const image =
  'postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325';
const container = 'onleash-restore-' + randomUUID();
const password = randomBytes(32).toString('hex');
const docker = (...args) =>
  execFileSync('docker', args, {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, POSTGRES_PASSWORD: password },
  }).trim();
const context = docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}');
if (process.env.DOCKER_HOST || !/^(npipe|unix):\/\//.test(context))
  throw Error('Use a local Docker daemon');

const id = docker(
  'run',
  '--pull',
  'never',
  '--rm',
  '-d',
  '--name',
  container,
  '-e',
  'POSTGRES_PASSWORD',
  '-p',
  '127.0.0.1::5432',
  image,
);
try {
  const port = /^127\.0\.0\.1:(\d+)$/.exec(docker('port', id, '5432/tcp'))?.[1];
  if (!port) throw Error('Expected one loopback port');
  for (let i = 0; ; i++) {
    const ready = spawnSync(
      'docker',
      ['exec', id, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'],
      { windowsHide: true, timeout: 5000 },
    );
    if (ready.status === 0) break;
    if (i >= 59) throw Error('Disposable PostgreSQL did not start');
    await wait(500);
  }
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/vitest/vitest.mjs',
      'run',
      'apps/api/test/api.test.ts',
      '-t',
      'restores signed delivery evidence',
      '--disableConsoleIntercept',
    ],
    {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 120000,
      env: {
        ...process.env,
        ONLEASH_RESTORE_FIXTURE: container,
        TEST_DATABASE_URL: 'postgres://postgres:' + password + '@127.0.0.1:' + port + '/postgres',
      },
    },
  );
  const report = result.stdout
    ?.split(/\r?\n/)
    .find((line) => line.startsWith('Restore evidence: '));
  if (result.status !== 0 || !report) {
    process.stderr.write((result.stderr ?? '').replaceAll(password, '[redacted]'));
    throw Error('Restore drill failed or did not run');
  }
  process.stdout.write(report + '\n');
} finally {
  docker('rm', '-f', '-v', id);
}
