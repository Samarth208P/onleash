import { setTimeout, clearTimeout } from 'node:timers';
import process from 'node:process';
import { connectDatabase } from '../src/database.ts';
import { runAction } from '../src/services/actions/index.ts';

const [schema, phase] = process.argv.slice(2);
if (!process.send || !/^test_[a-f0-9]{32}$/.test(schema) || !['before', 'after'].includes(phase)) {
  throw Error('Requires the isolated action crash fixture');
}
const sql = connectDatabase(process.env.TEST_DATABASE_URL, schema);
// The parent owns the simulated provider record. Neither path can contact GitHub.
function waitForTermination(body) {
  process.send({ phase, body });
  return new Promise(() => {});
}
globalThis.fetch = async (url, init) => {
  if (url.endsWith('/access_tokens')) {
    if (phase === 'before') return waitForTermination();
    return globalThis.Response.json({ token: 'scoped' });
  }
  if (url.endsWith('/docs'))
    return globalThis.Response.json({
      id: 1,
      archived: false,
      disabled: false,
      has_issues: true,
      full_name: 'acme/docs',
      description: null,
    });
  if (url.endsWith('/issues/42'))
    return globalThis.Response.json({ id: 2, number: 42, title: 'Docs' });
  if (url.endsWith('/comments')) return waitForTermination(JSON.parse(init.body).body);
  throw Error('Unexpected fixture request');
};
const timeout = setTimeout(() => process.exit(1), 12000);
try {
  await runAction(sql);
} finally {
  clearTimeout(timeout);
  await sql.end({ timeout: 1 });
}
