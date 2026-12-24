import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import process from 'node:process';
import { URL } from 'node:url';

// Never join Compose or accept DATABASE_URL. Only a temporary loopback network.
const previous = process.argv[2] ?? 'onleash-owner:rollback-0015-f75e8cf6';
const candidate = process.argv[3] ?? 'onleash-owner:local';
// Derive the expected ledger from this checkout independently of the image.
const directory = new URL('../apps/api/migrations/', import.meta.url);
const files = readdirSync(directory)
  .filter((name) => name.endsWith('.sql'))
  .sort();
if (!files.length) throw Error('Missing migration files');
const checksums = files.map((name, index) => {
  if (!name.startsWith(String(index + 1).padStart(4, '0') + '_'))
    throw Error('Unexpected migration order');
  const sql = readFileSync(new URL(name, directory), 'utf8').replace(/\r\n/g, '\n');
  return createHash('sha256').update(sql).digest('hex');
});
const ledger = createHash('sha256').update(JSON.stringify(checksums)).digest('hex');
const postgres =
  'postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325';
const password = randomBytes(32).toString('hex');
const docker = (args, input) =>
  execFileSync('docker', args, {
    input,
    encoding: 'utf8',
    timeout: 120000,
    env: { ...process.env, POSTGRES_PASSWORD: password },
  }).trim();
for (const ref of [previous, candidate]) {
  if (!/^[a-z0-9][a-z0-9._/-]*:[a-z0-9][a-z0-9_.-]*$/.test(ref))
    throw Error('Expected a local image tag');
  docker(['image', 'inspect', ref, '--format', '{{.Id}}']);
}
// Backport only the ledger reader and SQL assets. Never relax the readiness check.
const rollback = 'onleash-drill:reader-' + randomBytes(8).toString('hex');
docker(
  ['build', '--quiet', '--network', 'none', '-t', rollback, '-'],
  [
    'FROM ' + candidate + ' AS release',
    'FROM ' + previous,
    'COPY --from=release /workspace/apps/api/dist/database.js /workspace/apps/api/dist/database.js',
    'COPY --from=release /workspace/apps/api/dist/retention-options.js /workspace/apps/api/dist/retention-options.js',
    'COPY --from=release /workspace/apps/api/migrations/ /workspace/apps/api/migrations/',
    '',
  ].join('\n'),
);
const fixture = readFileSync(new URL('./tenant-drill-fixture.mjs', import.meta.url), 'utf8');
try {
  for (const version of [11, 15]) {
    const db = docker([
      'run',
      '--rm',
      '-d',
      '--network',
      'none',
      '-e',
      'POSTGRES_PASSWORD',
      postgres,
    ]);
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          docker(['exec', db, 'pg_isready', '-q', '-h', '127.0.0.1']);
          break;
        } catch (error) {
          if (attempt >= 30) throw error;
          await delay(1000);
        }
      }
      const run = (image, phase) =>
        docker(
          [
            'run',
            '--rm',
            '--pull',
            'never',
            '-i',
            '--network',
            'container:' + db,
            '-e',
            'POSTGRES_PASSWORD',
            '--entrypoint',
            'node',
            image,
            '--input-type=module',
            '-',
            phase,
            String(version),
            ledger,
          ],
          fixture,
        );
      const digest = run(candidate, 'upgrade');
      if (!/^[0-9a-f]{64}$/.test(digest)) throw Error('Missing fixture checksum');
      for (const [image, phase] of [
        [candidate, 'candidate'],
        [previous, 'incompatible'],
        [rollback, 'rollback'],
        [candidate, 'resumed'],
      ]) {
        if (run(image, phase) !== digest) throw Error('State changed during ' + phase);
      }
      process.stdout.write(
        'Schema ' +
          version +
          ' to ' +
          files.length +
          ' passed. Previous build rejected, compatible reader and candidate matched. Dispatch stayed off.\n',
      );
    } finally {
      docker(['rm', '-f', db]);
    }
  }
} finally {
  docker(['image', 'rm', rollback]);
}
