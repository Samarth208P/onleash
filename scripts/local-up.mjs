import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import process from 'node:process';

const github = process.argv.includes('--github');
if (github && !existsSync('.env.github-local'))
  throw Error('Complete the GitHub fixture setup first.');
const args = [
  'compose',
  ...(github ? ['--env-file', '.env.github-local'] : []),
  '-p',
  'onleash-owner',
  '-f',
  'compose.yaml',
  '-f',
  'compose.local.yaml',
];
const compose = (...cmd) => execFileSync('docker', [...args, ...cmd], { stdio: 'inherit' });
compose('config', '--quiet');
if (
  process.argv.includes('--build') ||
  !execFileSync('docker', ['image', 'ls', '-q', 'onleash-owner:local'], { encoding: 'utf8' }).trim()
)
  compose('build', 'api');
// The runtime and worker share the API network. Shut down consumers before a replacement.
compose('stop', 'worker', 'runtime');
compose('up', '-d', '--no-build', '--wait', '--wait-timeout', '150');
await import('./local-check.mjs');
