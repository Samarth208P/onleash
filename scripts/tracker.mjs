export function parseTasks(source) {
  const tasks = new Map();
  for (const line of source.split(/\r?\n/)) {
    if (!line.startsWith('- [')) continue;
    const row =
      /^- \[([x ])\] ([A-Z]+-\d{3}) · (P[0-3]) · (Done|In progress|Ready|Verification|Blocked) · (-|[A-Z]+-\d{3}(?:, [A-Z]+-\d{3})*) — (.+?) → .+/.exec(
        line,
      );
    if (!row) throw Error(line);
    const [, mark, id, priority, status, refs, title] = row;
    if (tasks.has(id) || (mark === 'x') !== (status === 'Done')) throw Error(id);
    tasks.set(id, { id, priority, status, title, deps: refs.match(/[A-Z]+-\d+/g) ?? [] });
  }

  const review = tasks.get('QA-019');
  const launch = tasks.get('QA-020');
  if (review?.priority !== 'P0') throw Error('Missing P0 release review QA-019');
  if (launch?.priority !== 'P0' || !launch.deps.includes(review.id))
    throw Error('QA-020 must require QA-019');

  // Release review covers every P0, even those outside the rehearsal chain.
  for (const task of tasks.values()) {
    if (
      task.priority === 'P0' &&
      task !== review &&
      task !== launch &&
      !review.deps.includes(task.id)
    )
      review.deps.push(task.id);
  }
  const visiting = new Set();
  const checked = new Set();
  function visit(id) {
    if (checked.has(id)) return;
    if (visiting.has(id)) throw Error('Dependency cycle at ' + id);
    const task = tasks.get(id);
    if (!task) throw Error('Unknown prerequisite ' + id);
    visiting.add(id);
    for (const dep of task.deps) {
      visit(dep);
      if (task.status === 'Done' && tasks.get(dep).status !== 'Done')
        throw Error(id + ' marked Done before ' + dep);
    }
    visiting.delete(id);
    checked.add(id);
  }
  for (const id of tasks.keys()) visit(id);
  return tasks;
}

export function launchImpact(open) {
  const tasks = new Map(open.map((task) => [task.id, task]));
  const impact = new Map(open.map((task) => [task.id, 0]));
  for (const task of open) {
    if (task.priority !== 'P0' || ['QA-019', 'QA-020'].includes(task.id)) continue;
    const seen = new Set();
    const pending = [...task.deps];
    while (pending.length) {
      const id = pending.pop();
      if (seen.has(id) || !tasks.has(id)) continue;
      seen.add(id);
      impact.set(id, impact.get(id) + 1);
      pending.push(...tasks.get(id).deps);
    }
  }
  return impact;
}

export function checkTotals(source, tasks) {
  const all = [...tasks.values()];
  const completed = (group) => group.filter((task) => task.status === 'Done').length;
  const done = completed(all);
  const future = all.filter((task) => task.id.startsWith('FUT-') && task.status !== 'Done').length;
  const headline = `${done} of ${all.length} tasks complete.** ${all.length - done} remain, including ${future} future options.`;
  if (!source.includes(headline)) throw Error('Update tracker summary to ' + headline);
  for (const priority of ['P0', 'P1', 'P2', 'P3']) {
    const group = all.filter((task) => task.priority === priority);
    const count = completed(group);
    const expected = `| ${group.length} | ${count} | ${group.length - count} |`;
    const rows = source.split(/\r?\n/).filter((line) => line.startsWith('| ' + priority + ' · '));
    if (rows.length !== 1 || !rows[0].endsWith(expected))
      throw Error('Update ' + priority + ' totals to ' + expected);
  }
}
