import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { parseTasks, checkTotals, launchImpact } from './tracker.mjs';

const tracker = readFileSync(new URL('../docs/TRACKER.md', import.meta.url), 'utf8');
test('candidate mode lists the open P0 rows before review and refuses unknown flags', () => {
  const run = (flag) =>
    spawnSync(process.execPath, ['scripts/task-queue.mjs', flag], { encoding: 'utf8' });
  const required = [...tracker.matchAll(/^- \[ \] (\S+) · P0 · /gm)]
    .map((match) => match[1])
    .filter((id) => !['QA-019', 'QA-020'].includes(id));
  const result = run('--candidate');
  assert.equal(result.status, required.length ? 1 : 0);
  assert.deepEqual(result.stdout.match(/^[A-Z]+-\d{3}/gm)?.sort() ?? [], required.sort());
  assert.equal(run('--candidte').status, 2);
});
const fixture = `- [ ] AUTH-001 · P0 · Verification · - — Verify login → Use a registered origin.
- [x] QA-017 · P0 · Done · - — Rehearse → Exercise rollback.
- [ ] QA-019 · P0 · Verification · QA-017 — Review → Verify launch gates.
- [ ] QA-020 · P0 · Blocked · QA-019 — Launch → Obtain approval.
- [ ] FUT-001 · P2 · Ready · QA-020 — Future → Evaluate later.`;

test('release review waits for unrelated P0 work and excludes launch and future tasks', () => {
  const tasks = parseTasks(fixture);
  assert.deepEqual(tasks.get('QA-019').deps.sort(), ['AUTH-001', 'QA-017']);
  assert.throws(
    () => parseTasks(fixture.replace('[ ] QA-019 · P0 · Verification', '[x] QA-019 · P0 · Done')),
    /QA-019.*AUTH-001/,
  );
});

test('counts each dependent P0 once across branches and excludes review and launch', () => {
  const tasks = parseTasks(
    fixture +
      `
- [ ] OPS-001 · P0 · Ready · AUTH-001 — First → Test.
- [ ] OPS-002 · P0 · Ready · AUTH-001 — Second → Test.
- [ ] OPS-003 · P0 · Ready · OPS-001, OPS-002 — Both → Test.
- [ ] INT-001 · P1 · Ready · AUTH-001 — Optional → Test.`,
  );
  const impact = launchImpact([...tasks.values()].filter((t) => t.status !== 'Done'));
  assert.equal(impact.get('AUTH-001'), 3);
  assert.equal(impact.get('OPS-001'), 1);
  assert.equal(impact.get('OPS-003'), 0);
});

test('rejects broken dependency graphs and missing release gates', () => {
  assert.throws(() => parseTasks(fixture.replace('Blocked · QA-019', 'Blocked · -')), /QA-020/);
  assert.throws(
    () => parseTasks(fixture.replace('Verification · -', 'Verification · OPS-999')),
    /OPS-999/,
  );
  assert.throws(
    () => parseTasks(fixture.replace('Verification · -', 'Verification · QA-020')),
    /cycle/i,
  );
  assert.throws(() => parseTasks(fixture.replace('P0', 'P9')), /AUTH-001/);
});

test('summary and priority counts must match actual task rows', () => {
  const tasks = parseTasks(tracker);
  checkTotals(tracker, tasks);
  assert.throws(
    () => checkTotals(tracker.replace(/\d+ of \d+ tasks complete/, '0 of 0 tasks complete'), tasks),
    /summary/i,
  );
  assert.throws(
    () => checkTotals(tracker.replace(/(\| P0 · [^|]+\| )\d+/, '$1' + '9999'), tasks),
    /P0/,
  );
});
