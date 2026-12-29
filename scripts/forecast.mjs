import { readFileSync } from 'node:fs';
import process from 'node:process';
import console from 'node:console';
import { scalingReview } from './scaling.mjs';
import { forecast, reconcile } from './capacity.mjs';

if (process.argv.length !== 3) throw Error('Provide a redacted JSON file of aggregate readings');
let input;
try {
  input = JSON.parse(readFileSync(process.argv[2], 'utf8'));
} catch {
  throw Error('Unable to read capacity inputs');
}
if (!input || typeof input !== 'object' || Array.isArray(input))
  throw Error('Expected a report object');
const report = 'daily' in input || 'periodStart' in input ? reconcile(input) : forecast(input);
if ('scaling' in input) {
  report.scaling = scalingReview(report, input.scaling);
  if (report.scaling.decision !== 'within_targets') process.exitCode = 1;
}
console.log(JSON.stringify(report, null, 2));
if (!report.complete || report.reconciled === false || report.percent >= 100) process.exitCode = 1;
