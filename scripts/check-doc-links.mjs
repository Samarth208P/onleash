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
