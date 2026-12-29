import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { parseTasks, checkTotals, launchImpact } from './tracker.mjs';

const source = readFileSync(new URL('../docs/TRACKER.md', import.meta.url), 'utf8');
const tasks = parseTasks(source);
checkTotals(source, tasks);

const open = [...tasks.values()].filter((t) => t.status !== 'Done');
const pending = (t) => t.deps.filter((id) => tasks.get(id).status !== 'Done');
if (process.argv.length === 3 && process.argv[2] === '--candidate') {
  const blockers = pending(tasks.get('QA-019'));
  console.log(blockers.length, 'open prerequisites for QA-019');
  for (const id of blockers) {
    const task = tasks.get(id);
    console.log(id, task.status, task.title);
  }
  if (blockers.length) process.exitCode = 1;
  else console.log('Ready for manual candidate review. Deployment still requires approval.');
} else if (process.argv.length !== 2) {
  console.error('Usage: node scripts/task-queue.mjs [--candidate]');
  process.exitCode = 2;
} else {
  const impact = launchImpact(open);
  console.log(tasks.size - open.length, 'done of', tasks.size);
  for (const priority of ['P0', 'P1', 'P2', 'P3']) {
    const group = open.filter((t) => t.priority === priority);
    const roots = group
      .filter((t) => !pending(t).length)
      .sort((a, b) => impact.get(b.id) - impact.get(a.id));
    console.log(
      priority,
      group.length,
      'open,',
      group.length - roots.length,
      'waiting on prerequisites',
    );
    for (const t of roots) {
      const next = open.filter((u) => u.deps.includes(t.id) && pending(u).length === 1);
      console.log(
        ' ',
        t.id,
        t.status,
        t.title,
        '| downstream P0 tasks before review:',
        impact.get(t.id),
        '| clears last prerequisite for',
        next.map((u) => u.id).join(', ') || 'none',
      );
    }
  }
}
