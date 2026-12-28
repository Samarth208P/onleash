import console from 'node:console';
import { URL } from 'node:url';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../docs/TRACKER.md', import.meta.url), 'utf8');
const tasks = new Map();
for (const line of source.split(/\r?\n/)) {
  if (!line.startsWith('- [')) continue;
  const row = /^- \[([x ])\] (\S+) · (P\d) · (.+?) · (.*?) — (.*?) → /.exec(line);
  if (!row) throw Error(line);
  const [, mark, id, priority, status, refs, title] = row;
  if (tasks.has(id) || (mark === 'x') !== (status === 'Done')) throw Error(id);
  tasks.set(id, { id, priority, status, title, deps: refs.match(/[A-Z]+-\d+/g) ?? [] });
}

const open = [...tasks.values()].filter((t) => t.status !== 'Done');
const pending = (t) => t.deps.filter((id) => tasks.get(id).status !== 'Done');
console.log(tasks.size - open.length, 'done of', tasks.size);
for (const priority of ['P0', 'P1', 'P2', 'P3']) {
  const group = open.filter((t) => t.priority === priority);
  const roots = group.filter((t) => !pending(t).length);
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
      '| clears last prerequisite for',
      next.map((u) => u.id).join(', ') || 'none',
    );
  }
}
