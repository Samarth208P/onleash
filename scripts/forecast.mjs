import { readFileSync } from 'node:fs';
import process from 'node:process';
import console from 'node:console';
import { forecast } from './capacity.mjs';

if (process.argv.length !== 3) throw Error('Provide a redacted JSON file of aggregate readings');
let input;
try {
  input = JSON.parse(readFileSync(process.argv[2], 'utf8'));
} catch {
  throw Error('Unable to read capacity inputs');
}
const report = forecast(input);
console.log(JSON.stringify(report, null, 2));
if (!report.complete || report.percent >= 100) process.exitCode = 1;
