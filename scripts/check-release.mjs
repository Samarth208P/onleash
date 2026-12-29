import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import console from 'node:console';
import process from 'node:process';
import { findCredential, checkExceptions } from './release-guards.mjs';
import { parseTasks, checkTotals } from './tracker.mjs';

const tracker = readFileSync('docs/TRACKER.md', 'utf8');
checkTotals(tracker, parseTasks(tracker));

const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' });
for (const file of tracked.split('\0').filter(Boolean)) {
  if (!lstatSync(file).isFile()) continue;
  const contents = readFileSync(file);
  if (contents.includes(0)) continue;
  const finding = findCredential(contents.toString('utf8'));
  if (finding) {
    console.error('Possible ' + finding + ' in ' + JSON.stringify(file));
    process.exitCode = 1;
  }
}
const records = readFileSync('docs/dependency-exceptions.json', 'utf8');
let exceptions;
try {
  exceptions = JSON.parse(records);
} catch {
  throw Error('Invalid exception file');
}
checkExceptions(exceptions);
