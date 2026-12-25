import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import process from 'node:process';

// Validate declarations only. Never dereference a label or print untrusted input.
const stages = ['preview', 'staging', 'production'];
const roles = [
  'migrationDb',
  'apiDb',
  'workerDb',
  'signing',
  'setup',
  'runtime',
  'agentSeed',
  'githubLogin',
  'githubInstall',
  'githubWebhook',
  'githubSigning',
];
function requireKeys(value, keys, scope) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(value, key))
  )
    throw Error(scope + ' has missing or unexpected fields');
}
function check(inventory) {
  requireKeys(inventory, stages, 'inventory');
  const used = new Map();
  function claim(value, field) {
    if (used.has(value)) throw Error(field + ' repeats ' + used.get(value));
    used.set(value, field);
  }
  for (const stage of stages) {
    const entry = inventory[stage];
    requireKeys(entry, ['web', 'api', 'database', 'secrets'], stage);
    for (const name of ['web', 'api']) {
      const field = stage + '.' + name;
      const input = entry[name];
      if (
        typeof input !== 'string' ||
        !/^https?:\/\/[a-z0-9.-]+(:[0-9]+)?\/?$/i.test(input) ||
        !URL.canParse(input)
      )
        throw Error(field + ' requires a bare origin');
      const url = new URL(input);
      const hostname = url.hostname.replace(/\.$/, '');
      const loopback =
        hostname === 'localhost' ||
        hostname.endsWith('.localhost') ||
        /^127(?:\.\d{1,3}){3}$/.test(hostname);
      const privateIp =
        /^(?:0|10)(?:\.\d{1,3}){3}$/.test(hostname) ||
        /^(?:169\.254|192\.168)(?:\.\d{1,3}){2}$/.test(hostname) ||
        /^172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}$/.test(hostname);
      if (stage === 'preview' && loopback) url.hostname = 'localhost';
      else if (url.protocol !== 'https:' || loopback || privateIp)
        throw Error(field + ' requires a hosted HTTPS origin');
      else url.hostname = hostname;
      claim(url.origin, field);
    }
    if (typeof entry.database !== 'string' || !/^db:[a-z0-9][a-z0-9-]{0,62}$/.test(entry.database))
      throw Error(stage + '.database requires a resource label');
    claim(entry.database, stage + '.database');
    requireKeys(entry.secrets, roles, stage + '.secrets');
    for (const role of roles) {
      const label = entry.secrets[role];
      const field = stage + '.secrets.' + role;
      if (typeof label !== 'string' || !/^ref:[a-z0-9-]+\/[a-z0-9-]{1,64}$/.test(label))
        throw Error(field + ' requires a reference label');
      // Compose uses one restricted runtime login for API and worker.
      if (stage === 'preview' && role === 'workerDb' && label === entry.secrets.apiDb) continue;
      claim(label, field);
      if (!label.startsWith('ref:' + stage + '/'))
        throw Error(field + ' belongs to a different inventory');
    }
  }
}
const file = process.argv[2];
let inventory;
try {
  if (process.argv.length === 3 && file.endsWith('.json'))
    inventory = JSON.parse(await readFile(file, 'utf8'));
} catch {
  // File and parser errors may contain paths or input values.
}
try {
  check(inventory);
  process.stdout.write(
    'Environment inventory declares distinct origins, databases and secret references. Deployment unverified.\n',
  );
} catch (error) {
  process.stderr.write('Environment inventory rejected. ' + error.message + '\n');
  process.exitCode = 1;
}
