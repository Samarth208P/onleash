import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import process from 'node:process';
import console from 'node:console';

const tracked = execFileSync('git', ['ls-files', '-z', '*.md'], { encoding: 'utf8' });
for (const file of tracked.split('\0').filter(Boolean)) {
  const lines = readFileSync(file, 'utf8').split('\n');
  for (const [i, line] of lines.entries()) {
    for (const match of line.matchAll(/\]\(([^)\s]+)\)/g)) {
      const path = match[1].split(/[?#]/)[0];
      if (!path || path.includes(':') || path.startsWith('/')) continue;
      if (!existsSync(resolve(dirname(file), decodeURIComponent(path)))) {
        console.error(file + ':' + (i + 1) + ' missing target ' + path);
        process.exitCode = 1;
      }
    }
  }
}

const routes = new Set();
for (const line of readFileSync('docs/entry-routes.md', 'utf8').split('\n')) {
  const row = /^\| (web|sample-portal) \| `([^\x60]+)` \|/.exec(line);
  if (!row) continue;
  const key = row[1] + row[2];
  if (routes.has(key)) throw Error('Duplicate entry route ' + key);
  routes.add(key);
}
const files = execFileSync(
  'git',
  [
    'ls-files',
    '--cached',
    '--others',
    '--exclude-standard',
    '-z',
    'apps/web/src/app',
    'apps/sample-portal/src/app',
  ],
  { encoding: 'utf8' },
);
for (const file of files.split('\0')) {
  const route = /^apps\/([^/]+)\/src\/app(.*?)\/(?:page\.tsx|route\.ts)$/.exec(file);
  if (!route) continue;
  const key = route[1] + (route[2] || '/');
  if (!routes.delete(key)) {
    console.error('Missing entry route', key);
    process.exitCode = 1;
  }
}
for (const key of routes) {
  console.error('Stale entry route', key);
  process.exitCode = 1;
}
