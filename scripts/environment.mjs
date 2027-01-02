import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

const database = ['DATABASE_URL', 'DATABASE_SCHEMA'];
const runtime = ['LEASH_RUNTIME_URL', 'LEASH_RUNTIME_SECRET'];
const chainReads = [
  'LEASH_SEPOLIA_RPC_URL',
  'LEASH_ENS_ISSUER_ADDRESS',
  'LEASH_ENS_WRITER_ADDRESS',
  'LEASH_RECEIPT_ADDRESS',
  'LEASH_RECEIPT_ORGANIZER',
  'LEASH_EXECUTOR_ADDRESS',
  'LEASH_BROADCASTER_ADDRESS',
  'LEASH_RECOVERY_ADDRESS',
];
const github = [
  'GITHUB_APP_ID',
  'GITHUB_APP_PRIVATE_KEY_FILE',
  'GITHUB_APP_PRIVATE_KEY',
  'LEASH_GITHUB_STATE_SECRET',
];
const api = [
  ...database,
  'ONLEASH_DATABASE_FINGERPRINT',
  ...runtime,
  ...chainReads,
  ...github,
  'ONLEASH_ACTIONS_ENABLED',
  'ONLEASH_MULTI_INSTALLATIONS',
  'ONLEASH_CAPACITY_PERCENT',
  'ONLEASH_ACTION_BATCH_COUNT',
  'ONLEASH_ACTION_BATCH_MS',
  'ONLEASH_GITHUB_APP_SLUG',
  'ONLEASH_GITHUB_APP_ID',
  'ONLEASH_GITHUB_PRIVATE_KEY',
  'PUBLIC_API_URL',
  'LEASH_SIGNING_KEY_FILE',
  'LEASH_SIGNING_KEY',
  'LEASH_SETUP_SECRET',
];

/** Root-file configuration is opt-in per process, never merged wholesale into process.env. */
export const scopes = Object.freeze({
  api: [
    ...api,
    'LEASH_WEB_URL',
    'ONLEASH_MCP_CLIENTS',
    'LEASH_EXTERNAL_WORKER',
    'ONLEASH_WORKSPACE_ANALYTICS',
    'ONLEASH_CUSTOM_ROLES',
    'ONLEASH_NOTIFICATION_TARGETS',
    'ONLEASH_GITHUB_WEB_ORIGIN',
    'ONLEASH_GITHUB_CLIENT_ID',
    'ONLEASH_GITHUB_CLIENT_SECRET',
    'ONLEASH_GITHUB_WEBHOOK_SECRET',
    'GITHUB_LOGIN_WEB_ORIGIN',
    'ONLEASH_REGISTRATION_OPEN',
    'GITHUB_LOGIN_CLIENT_ID',
    'GITHUB_LOGIN_CLIENT_SECRET',
    'HOST',
    'PORT',
  ],
  worker: [...api, 'ONLEASH_NOTIFICATION_WEBHOOKS'],
  web: [
    'ONLEASH_REGISTRATION_OPEN',
    'ONLEASH_GITHUB_WEB_ORIGIN',
    'LEASH_API_URL',
    'LEASH_WEB_URL',
    'NEXT_PUBLIC_RECEIVER_URL',
    'GITHUB_APP_SLUG',
    'GITHUB_APP_CLIENT_ID',
    'GITHUB_APP_CLIENT_SECRET',
    'LEASH_GITHUB_STATE_SECRET',
  ],
  portal: [
    'ONLEASH_SITE_KEY',
    'ONLEASH_DEMO_EDITOR_SECRET',
    'LEASH_API_URL',
    'LEASH_SEPOLIA_RPC_URL',
    'LEASH_RECEIPT_ADDRESS',
    'LEASH_RECEIPT_ORGANIZER',
    'LEASH_WEB_URL',
    'LEASH_PORTAL_URL',
    'LEASH_ORGANIZATION_KEY',
    'LEASH_ORGANIZATION_ID',
    'LEASH_EVENT_ID',
    'LEASH_EVENT_ROLE',
    'LEASH_EVENT_RESOURCE',
    'LEASH_EVENT_ACTION',
    'PORTAL_DATABASE_URL',
    'PORTAL_DATABASE_SCHEMA',
  ],
  research: [...runtime, 'LEASH_AGENT_SEED', 'LEASH_RUNTIME_HOST', 'LEASH_RUNTIME_PORT'],
  'receipt-runtime': [
    ...runtime,
    'LEASH_AGENT_SEED',
    'LEASH_RUNTIME_HOST',
    'LEASH_RUNTIME_PORT',
    'LEASH_RUNTIME_EXECUTOR_SEED',
    'LEASH_RECEIPT_ADDRESS',
    'LEASH_RECEIPT_ORGANIZER',
    'LEASH_MAX_FEE_WEI',
  ],
  chain: [
    ...database,
    ...runtime,
    ...chainReads,
    'PUBLIC_API_URL',
    'LEASH_WALLET_RPC',
    'LEASH_MAX_FEE_WEI',
    'LEASH_RECEIPT_ORGANIZER',
    'LEASH_RECEIPT_SIGNER',
    'LEASH_PARENT_WALLET_FILE',
    'LEASH_OPERATIONAL_WALLETS_FILE',
  ],
  migration: ['LEASH_MIGRATION_DATABASE_URL', 'LEASH_MIGRATION_DATABASE_SCHEMA'],
  organization: database,
  keygen: [],
  'github-check': [
    'GITHUB_APP_ID',
    'GITHUB_APP_SLUG',
    'GITHUB_APP_PRIVATE_KEY_FILE',
    'GITHUB_DEMO_REPOSITORY',
  ],
  'identity-read': [...chainReads, 'LEASH_MAX_FEE_WEI'],
  'identity-bootstrap': ['LEASH_SEPOLIA_RPC_URL', 'LEASH_BOOTSTRAP_MAX_FEE_WEI'],
});

const directories = {
  api: 'apps/api',
  worker: 'apps/api',
  web: 'apps/web',
  portal: 'apps/sample-portal',
  research: 'packages/agent',
  'receipt-runtime': 'packages/agent',
  chain: 'apps/api',
  migration: 'apps/api',
  organization: 'apps/api',
  keygen: 'apps/api',
  'github-check': 'packages/github',
  'identity-read': 'packages/identity',
  'identity-bootstrap': 'packages/identity',
};

const projectVariable =
  /^(?:ONLEASH_|LEASH_|GITHUB_|DATABASE_|PORTAL_|NEXT_PUBLIC_|SUPABASE_|GEMINI_|OPENAI_)|^(?:PUBLIC_API_URL|HOST|PORT)$/i;
const fileVariables = new Set([
  'LEASH_SIGNING_KEY_FILE',
  'GITHUB_APP_PRIVATE_KEY_FILE',
  'LEASH_PARENT_WALLET_FILE',
  'LEASH_OPERATIONAL_WALLETS_FILE',
]);

// Translate only keys the selected service already accepts. In particular,
// never synthesize aliases for ONLEASH_ACTIONS_ENABLED or GitHub app credentials.
function scopedValues(scope, source) {
  const values = {};
  for (const name of scopes[scope]) {
    const alias = name.startsWith('LEASH_') ? 'ON' + name : name;
    const original = source[name];
    const renamed = source[alias];
    if (original !== undefined && renamed !== undefined && original !== renamed)
      throw new Error('Conflicting environment names for ' + name);
    const value = renamed ?? original;
    if (value !== undefined) values[name] = value;
  }
  return values;
}

/** Keep OS/tooling settings, remove inherited application credentials, then select the scope. */
export function serviceEnvironment(scope, rootValues, inherited, rootDirectory) {
  if (!Object.hasOwn(scopes, scope)) throw new Error('Unknown Leash environment scope');
  const configured = {};
  for (const [name, value] of Object.entries(inherited)) {
    if (value === undefined || !projectVariable.test(name)) continue;
    const canonical = name.toUpperCase();
    if (Object.hasOwn(configured, canonical) && configured[canonical] !== value)
      throw new Error(`Conflicting environment variable casing for ${canonical}`);
    configured[canonical] = value;
  }
  const file = scopedValues(scope, rootValues);
  const overrides = scopedValues(scope, configured);
  const selected = Object.fromEntries(
    Object.entries(inherited).filter(
      ([name, value]) => value !== undefined && !projectVariable.test(name),
    ),
  );
  for (const name of scopes[scope]) {
    const fromProcess = Object.hasOwn(overrides, name);
    const value = fromProcess ? overrides[name] : file[name];
    // Empty values explicitly disable a root value. Required fields still fail service validation.
    if (value === undefined || value === '') continue;
    selected[name] =
      !fromProcess && fileVariables.has(name) ? resolve(rootDirectory, value) : value;
  }
  // A split HTTP process only needs the App ID to accept proposals.
  if (scope === 'api' && selected.LEASH_EXTERNAL_WORKER === 'true')
    delete selected.ONLEASH_GITHUB_PRIVATE_KEY;
  if (scope === 'migration') {
    for (const suffix of ['URL', 'SCHEMA']) {
      const source = `LEASH_MIGRATION_DATABASE_${suffix}`;
      if (!selected[source]) throw new Error(`Set ${source} explicitly for migrations`);
      selected[`DATABASE_${suffix}`] = selected[source];
      delete selected[source];
    }
  }
  if (scope === 'research' || scope === 'receipt-runtime') {
    for (const suffix of ['HOST', 'PORT']) {
      const source = `LEASH_RUNTIME_${suffix}`;
      // Platform-provided listener settings apply only when explicitly inherited.
      const value = Object.hasOwn(overrides, source)
        ? overrides[source]
        : Object.hasOwn(configured, suffix)
          ? configured[suffix]
          : selected[source];
      if (value) selected[suffix] = value;
      delete selected[source];
    }
  }
  return selected;
}

/** Reject legacy service files without opening them; Next would otherwise load them again. */
export async function loadServiceEnvironment(scope, rootDirectory, inherited) {
  if (!Object.hasOwn(scopes, scope)) throw new Error('Unknown Leash environment scope');
  const directory = resolve(rootDirectory, directories[scope]);
  let names = [];
  try {
    names = await readdir(directory);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      // eslint-disable-next-line preserve-caught-error -- Do not retain private configuration paths in diagnostic causes.
      throw new Error('Could not inspect service configuration paths');
    }
  }
  if (names.some((name) => /^\.env(?:\.|$)/i.test(name) && name.toLowerCase() !== '.env.example'))
    throw new Error(`Move ${directories[scope]}/.env files into the root .env before starting`);
  let values = {};
  try {
    values = parseEnv(await readFile(resolve(rootDirectory, '.env'), 'utf8'));
  } catch (error) {
    // Hosted platforms inject environment variables and have no local root file.
    if (error.code !== 'ENOENT') {
      // eslint-disable-next-line preserve-caught-error -- A parse error may include private input; discard it.
      throw new Error('Could not load the root .env configuration');
    }
  }
  return serviceEnvironment(scope, values, inherited, rootDirectory);
}
