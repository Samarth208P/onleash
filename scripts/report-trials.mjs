import process from 'node:process';
import console from 'node:console';
import { trialWeek } from './trial-week.mjs';
if (process.argv.length !== 4) throw Error('Provide a local trial directory and UTC start date');
let report;
try {
  report = trialWeek(process.argv[2], process.argv[3]);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
console.log(JSON.stringify(report, null, 2));
if (!report.completedWeek || report.lateDays.length) process.exitCode = 1;
