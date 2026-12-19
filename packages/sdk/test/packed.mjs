import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';

const cli = process.env.npm_execpath;
if (!cli || basename(cli) !== 'npm-cli.js')
  throw Error('Run npm --prefix packages/sdk run test:pack');
const npm = (cwd, ...args) =>
  execFileSync(process.execPath, [cli, ...args, '--ignore-scripts'], { cwd, encoding: 'utf8' });
const dir = mkdtempSync(join(tmpdir(), 'onleash-sdk-'));
try {
  const [archive] = JSON.parse(npm(process.cwd(), 'pack', '--json', '--pack-destination', dir));
  assert.deepEqual(archive.files.map((f) => f.path).sort(), [
    'README.md',
    'dist/index.d.ts',
    'dist/index.js',
    'package.json',
  ]);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  npm(dir, 'install', '--no-audit', '--no-fund', '--prefer-offline', './' + archive.filename);
  copyFileSync('test/consumer.mjs', join(dir, 'consumer.mjs'));
  execFileSync(process.execPath, ['consumer.mjs'], { cwd: dir, stdio: 'inherit' });
  writeFileSync(
    join(dir, 'client.ts'),
    "import {integration, type Proposal} from '@leash/sdk'; const p: Proposal={action:'github:repo',repo:'example/project'}; integration('https://example.org');",
  );
  const compiler = createRequire(import.meta.url).resolve('typescript/bin/tsc');
  execFileSync(
    process.execPath,
    [compiler, '--noEmit', '--strict', '--module', 'NodeNext', '--target', 'ES2022', 'client.ts'],
    { cwd: dir, stdio: 'inherit' },
  );
  process.stdout.write('Verified ' + archive.filename + ' ' + archive.integrity + '\n');
} finally {
  if (dirname(dir) === tmpdir() && basename(dir).startsWith('onleash-sdk-'))
    rmSync(dir, { recursive: true, force: true });
}
