import { createInterface } from 'node:readline';
import { reconcileRequestLog } from './request-summary.mjs';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import console from 'node:console';
import { scalingReview } from './scaling.mjs';
import { forecast, reconcile } from './capacity.mjs';

const useLog = process.argv.length === 4 && process.argv[3] === '--request-log';
if (process.argv.length !== 3 && !useLog)
  throw Error('Provide a redacted JSON file of aggregate readings and optionally --request-log');
let input;
try {
  input = JSON.parse(readFileSync(process.argv[2], 'utf8'));
} catch {
  throw Error('Unable to read capacity inputs');
}
if (!input || typeof input !== 'object' || Array.isArray(input))
  throw Error('Expected a report object');
let requestLog;
if (useLog) {
  if (process.stdin.isTTY) throw Error('Pipe structured API logs to standard input');
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let failed = false;
  lines.on('error', () => {
    failed = true;
    lines.close();
  });
  try {
    requestLog = await reconcileRequestLog(input.daily, lines);
    if (failed) throw Error();
  } catch {
    throw Error('Unable to summarize request logs');
  } finally {
    lines.close();
  }
}
const report = 'daily' in input || 'periodStart' in input ? reconcile(input) : forecast(input);
if (requestLog) {
  report.requestLog = requestLog;
  if (requestLog.invalid || requestLog.issues.length) report.reconciled = false;
}
if ('scaling' in input) {
  report.scaling = scalingReview(report, input.scaling);
  if (report.scaling.decision !== 'within_targets') process.exitCode = 1;
}
console.log(JSON.stringify(report, null, 2));
if (!report.complete || report.reconciled === false || report.percent >= 100) process.exitCode = 1;
