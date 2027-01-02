import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { parseEnv, promisify } from 'node:util';
import { loadServiceEnvironment, scopes, serviceEnvironment } from './environment.mjs';

const execute = promisify(execFile);
const repo = fileURLToPath(new URL('../', import.meta.url));
const values = {
  DATABASE_URL: 'postgres://service:test@localhost/app',
  DATABASE_SCHEMA: 'app',
  LEASH_MIGRATION_DATABASE_URL: 'postgres://admin:test@localhost/app',
  LEASH_MIGRATION_DATABASE_SCHEMA: 'app',
  PORT: '3002',
  HOST: '127.0.0.1',
  LEASH_RUNTIME_PORT: '3003',
  LEASH_RUNTIME_HOST: '127.0.0.1',
  LEASH_RUNTIME_SECRET: 'test-runtime-credential',
  LEASH_RUNTIME_EXECUTOR_SEED: 'test-executor-seed',
  LEASH_AGENT_SEED: 'test-http-identity-seed',
  LEASH_SETUP_SECRET: 'test-setup-secret',
  LEASH_SIGNING_KEY: 'test-result-signing-key',
  GITHUB_APP_PRIVATE_KEY: 'test-app-signing-key',
  GITHUB_APP_CLIENT_SECRET: 'test-oauth-secret',
  LEASH_ORGANIZATION_KEY: 'test-organization-key',
  LEASH_WALLET_RPC: 'http://127.0.0.1:8545',
  LEASH_PARENT_WALLET_FILE: 'private/parent.json',
  LEASH_OPERATIONAL_WALLETS_FILE: 'private/roles.json',
  GEMINI_API_KEY: 'unused-test-credential',
  UNRECOGNIZED_SECRET: 'never-selected-from-root',
};

async function fixture(run) {
  const directory = await mkdtemp(join(tmpdir(), 'leash-env-test-'));
  try {
    await run(directory);
  } finally {
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep));
    await rm(directory, { recursive: true, force: true });
  }
}

test('every root template variable is assigned to an explicit scope', async () => {
  const template = parseEnv(await readFile(join(repo, '.env.example'), 'utf8'));
  const consumed = new Set(Object.values(scopes).flat());
  assert.deepEqual(
    Object.keys(template).filter((name) => !consumed.has(name)),
    [],
  );
});

test('normal services exclude migration and signing authorities from root and inherited values', () => {
  for (const scope of ['api', 'worker', 'web', 'portal', 'research']) {
    const env = serviceEnvironment(
      scope,
      values,
      { ...values, Path: '/tools', NODE_ENV: 'production' },
      repo,
    );
    assert.equal(env.LEASH_RUNTIME_EXECUTOR_SEED, undefined, scope);
    assert.equal(env.LEASH_MIGRATION_DATABASE_URL, undefined, scope);
    assert.equal(env.LEASH_WALLET_RPC, undefined, scope);
    assert.equal(env.LEASH_PARENT_WALLET_FILE, undefined, scope);
    assert.equal(env.GEMINI_API_KEY, undefined, scope);
    assert.equal(env.Path, '/tools');
    assert.equal(env.NODE_ENV, 'production');
  }
  const web = serviceEnvironment('web', values, {}, repo);
  assert.equal(web.GITHUB_APP_CLIENT_SECRET, values.GITHUB_APP_CLIENT_SECRET);
  assert.equal(web.DATABASE_URL, undefined);
  assert.equal(web.GITHUB_APP_PRIVATE_KEY, undefined);
  assert.equal(web.UNRECOGNIZED_SECRET, undefined);
  const portal = serviceEnvironment('portal', values, {}, repo);
  assert.equal(portal.LEASH_ORGANIZATION_KEY, values.LEASH_ORGANIZATION_KEY);
  assert.equal(portal.GITHUB_APP_CLIENT_SECRET, undefined);
  const researcher = serviceEnvironment('research', values, {}, repo);
  assert.equal(researcher.LEASH_AGENT_SEED, values.LEASH_AGENT_SEED);
  assert.equal(researcher.LEASH_SETUP_SECRET, undefined);
  assert.equal(researcher.LEASH_SIGNING_KEY, undefined);
  assert.equal(researcher.DATABASE_URL, undefined);
});

test('executor seed requires the explicit isolated receipt-runtime scope', () => {
  const env = serviceEnvironment('receipt-runtime', values, {}, repo);
  assert.equal(env.LEASH_RUNTIME_EXECUTOR_SEED, values.LEASH_RUNTIME_EXECUTOR_SEED);
  assert.equal(env.LEASH_AGENT_SEED, values.LEASH_AGENT_SEED);
  assert.equal(env.DATABASE_URL, undefined);
  assert.equal(env.LEASH_WALLET_RPC, undefined);
  const chain = serviceEnvironment('chain', values, {}, repo);
  assert.equal(chain.LEASH_WALLET_RPC, values.LEASH_WALLET_RPC);
  assert.equal(chain.LEASH_PARENT_WALLET_FILE, resolve(repo, values.LEASH_PARENT_WALLET_FILE));
  assert.equal(chain.LEASH_RUNTIME_EXECUTOR_SEED, undefined);
});

test('explicit migration scope maps only named migration credentials and never defaults to service SQL', () => {
  const env = serviceEnvironment('migration', values, {}, repo);
  assert.equal(env.DATABASE_URL, values.LEASH_MIGRATION_DATABASE_URL);
  assert.equal(env.DATABASE_SCHEMA, 'app');
  assert.equal(env.LEASH_MIGRATION_DATABASE_URL, undefined);
  assert.equal(env.LEASH_SIGNING_KEY, undefined);
  assert.throws(
    () => serviceEnvironment('migration', {}, { DATABASE_URL: values.DATABASE_URL }, repo),
    /LEASH_MIGRATION_DATABASE_URL/,
  );
  assert.throws(
    () => serviceEnvironment('migration', values, { LEASH_MIGRATION_DATABASE_SCHEMA: '' }, repo),
    /LEASH_MIGRATION_DATABASE_SCHEMA/,
  );
  assert.equal(serviceEnvironment('api', values, {}, repo).DATABASE_URL, values.DATABASE_URL);
});

test('process values override the same root key; explicit empty values disable root defaults', () => {
  const env = serviceEnvironment(
    'web',
    { LEASH_API_URL: 'https://root.example', GITHUB_APP_CLIENT_SECRET: 'root' },
    { LEASH_API_URL: 'https://host.example', GITHUB_APP_CLIENT_SECRET: '' },
    repo,
  );
  assert.equal(env.LEASH_API_URL, 'https://host.example');
  assert.equal(env.GITHUB_APP_CLIENT_SECRET, undefined);
});

test('renamed inputs preserve scope, caller precedence and explicit disabling', () => {
  const file = {
    ONLEASH_API_URL: 'https://root.example',
    ONLEASH_SIGNING_KEY_FILE: 'keys/result.pem',
    ONLEASH_RUNTIME_EXECUTOR_SEED: 'excluded',
    ONLEASH_RUNTIME_PORT: '4141',
    ONLEASH_MIGRATION_DATABASE_URL: 'postgres://fixture',
    ONLEASH_MIGRATION_DATABASE_SCHEMA: 'fixture',
  };
  assert.deepEqual(serviceEnvironment('web', file, {}, repo), {
    LEASH_API_URL: file.ONLEASH_API_URL,
  });
  assert.deepEqual(serviceEnvironment('web', file, { leash_api_url: '' }, repo), {});
  assert.deepEqual(serviceEnvironment('web', values, { onleash_api_url: 'caller' }, repo), {
    ...serviceEnvironment('web', values, {}, repo),
    LEASH_API_URL: 'caller',
  });
  assert.deepEqual(serviceEnvironment('migration', file, {}, repo), {
    DATABASE_URL: 'postgres://fixture',
    DATABASE_SCHEMA: 'fixture',
  });
  assert.deepEqual(
    serviceEnvironment('research', file, { onleash_runtime_executor_seed: 'excluded' }, repo),
    { PORT: '4141' },
  );
  assert.equal(
    serviceEnvironment('api', file, {}, repo).LEASH_SIGNING_KEY_FILE,
    resolve(repo, 'keys/result.pem'),
  );
});

test('conflicting prefixes fail without revealing values or enabling new scopes', () => {
  const conflict = { LEASH_API_URL: 'first-value', ONLEASH_API_URL: 'second-value' };
  for (const [root, env] of [
    [conflict, {}],
    [{}, conflict],
  ]) {
    assert.throws(() => serviceEnvironment('web', root, env, repo), {
      message: 'Conflicting environment names for LEASH_API_URL',
    });
  }
  assert.deepEqual(serviceEnvironment('api', {}, { LEASH_ACTIONS_ENABLED: 'true' }, repo), {});
});

test('Windows casing cannot bypass filtering and conflicting casing is rejected', () => {
  const env = serviceEnvironment(
    'research',
    {},
    { leash_runtime_executor_seed: 'blocked', leash_runtime_secret: 'allowed' },
    repo,
  );
  assert.equal(env.leash_runtime_executor_seed, undefined);
  assert.equal(env.LEASH_RUNTIME_EXECUTOR_SEED, undefined);
  assert.equal(env.LEASH_RUNTIME_SECRET, 'allowed');
  assert.throws(
    () => serviceEnvironment('web', {}, { LEASH_API_URL: 'one', leash_api_url: 'two' }, repo),
    /Conflicting environment variable casing/,
  );
});

test('root runtime port does not collide with API port and hosting listener overrides remain explicit', () => {
  assert.equal(serviceEnvironment('research', values, {}, repo).PORT, '3003');
  assert.equal(serviceEnvironment('api', values, {}, repo).PORT, '3002');
  assert.equal(serviceEnvironment('research', values, { PORT: '4500' }, repo).PORT, '4500');
  assert.equal(
    serviceEnvironment('research', values, { PORT: '4500', LEASH_RUNTIME_PORT: '4600' }, repo).PORT,
    '4600',
  );
});

test('root file paths resolve at repository root and caller-provided file paths retain their semantics', () => {
  const rootValues = { LEASH_SIGNING_KEY_FILE: 'private/result.pem' };
  assert.equal(
    serviceEnvironment('api', rootValues, {}, repo).LEASH_SIGNING_KEY_FILE,
    resolve(repo, 'private/result.pem'),
  );
  assert.equal(
    serviceEnvironment('api', rootValues, { LEASH_SIGNING_KEY_FILE: 'caller.pem' }, repo)
      .LEASH_SIGNING_KEY_FILE,
    'caller.pem',
  );
});

test('loader works without a local file for hosted environment injection', async () => {
  await fixture(async (root) => {
    const env = await loadServiceEnvironment('web', root, {
      LEASH_API_URL: 'https://api.example',
      LEASH_RUNTIME_EXECUTOR_SEED: 'excluded',
    });
    assert.equal(env.LEASH_API_URL, 'https://api.example');
    assert.equal(env.LEASH_RUNTIME_EXECUTOR_SEED, undefined);
  });
});

test('legacy service env files fail before Next can load them; errors never include values', async () => {
  await fixture(async (root) => {
    await mkdir(join(root, 'apps/web'), { recursive: true });
    await writeFile(join(root, 'apps/web/.env.local'), 'PRIVATE_VALUE=do-not-print');
    await assert.rejects(loadServiceEnvironment('web', root, {}), (error) => {
      assert.match(error.message, /root .env/);
      assert.doesNotMatch(error.message, /do-not-print/);
      return true;
    });
  });
});

test('Windows uppercase legacy env files cannot bypass the single-file rule', async () => {
  await fixture(async (root) => {
    await mkdir(join(root, 'apps/web'), { recursive: true });
    await writeFile(join(root, 'apps/web/.ENV.LOCAL'), 'PRIVATE_VALUE=do-not-print');
    await assert.rejects(loadServiceEnvironment('web', root, {}), /root .env/);
  });
});

test('launcher finds root configuration from a package cwd and preserves arguments without a shell', async () => {
  await fixture(async (root) => {
    await mkdir(join(root, 'scripts'));
    await mkdir(join(root, 'apps/web'), { recursive: true });
    for (const name of ['environment.mjs', 'with-env.mjs'])
      await copyFile(join(repo, 'scripts', name), join(root, 'scripts', name));
    await writeFile(
      join(root, '.env'),
      'LEASH_API_URL=https://root.example\nLEASH_RUNTIME_EXECUTOR_SEED=test-hidden\n',
    );
    const argument = 'literal $(not-a-command) `text`';
    const { stdout, stderr } = await execute(
      process.execPath,
      [
        join(root, 'scripts/with-env.mjs'),
        'web',
        'node',
        '-e',
        'process.stdout.write(JSON.stringify({url:process.env.LEASH_API_URL,excluded:process.env.LEASH_RUNTIME_EXECUTOR_SEED===undefined,arg:process.argv[1]}))',
        argument,
      ],
      {
        cwd: join(root, 'apps/web'),
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
      },
    );
    assert.equal(stderr, '');
    assert.deepEqual(JSON.parse(stdout), {
      url: 'https://root.example',
      excluded: true,
      arg: argument,
    });
  });
});
test('the boundary inventory rejects missing, shared and unsafe deployment metadata without echoing it', async () => {
  const checker = join(repo, 'scripts/check-environments.mjs');
  const sample = JSON.parse(await readFile(join(repo, 'docs/environments.example.json'), 'utf8'));
  await fixture(async (root) => {
    const inventory = join(root, 'inventory.json');
    const run = async (input) => {
      await writeFile(inventory, JSON.stringify(input));
      return execute(process.execPath, [checker, inventory]);
    };
    assert.match((await run(sample)).stdout, /distinct/);
    const local = globalThis.structuredClone(sample);
    local.preview.api = 'http://127.0.0.1:4000';
    local.preview.web = 'https://preview.localhost:3000';
    local.production.web = 'https://172.32.0.1';
    local.production.api = 'https://api.example.org.';
    assert.match((await run(local)).stdout, /distinct/);
    for (const change of [
      (x) => delete x.production,
      (x) => delete x.preview,
      (x) => (x.unexpected = x.preview),
      (x) => (x.production.secrets.workerDb = x.production.secrets.apiDb),
      (x) => (x.production.secrets.setup = 'ref:preview/foreign-setup'),
      (x) => (x.preview.web = 'https://PRODUCTION.example.invalid.'),
      (x) => (x.preview.api = 'http://127.0.0.1:3000'),
      (x) => (x.preview.api = 'http://127.0.0.2:4000'),
      (x) => (x.preview.web = 'http://preview.localhost:3000'),
      (x) => (x.preview.api = 'http://localhost.:4000'),
      (x) => (x.production.api = 'https://preview.localhost:4000'),
      (x) => (x.preview.api = 'http://127.secret-canary.example:4000'),
      (x) => (x.production.api = x.production.web.toUpperCase() + ':443/'),
      (x) => (x.production.web = 'http://localhost:3000'),
      (x) => (x.production.web = 'https://0.0.0.0'),
      (x) => (x.production.web = 'https://localhost..'),
      (x) => (x.production.api = 'https://service..example.org'),
      (x) => (x.production.web = 'https://-invalid.example.org'),
      (x) => (x.production.web = 'https://100.64.0.1'),
      (x) => (x.production.web = 'https://198.19.0.1'),
      (x) => (x.production.api = 'https://224.0.0.1'),
      (x) => (x.production.web = 'https://255.255.255.255'),
      (x) => (x.production.api = 'https://10.0.0.1'),
      (x) => (x.production.web = 'https://172.16.0.1'),
      (x) => (x.production.api = 'https://192.168.1.1'),
      (x) => (x.production.api = 'https://169.254.169.254'),
      (x) => (x.production.web = 'https://secret-canary@example.test'),
      (x) => (x.production.api = 'https://example.test/?secret-canary'),
      (x) => (x.production.database = x.preview.database),
      (x) => (x.production.database = 'postgres://secret-canary@example.test/app'),
      (x) => (x.preview.secrets.workerDb = x.production.secrets.signing),
      (x) => (x.preview.secrets.setup = 'secret-canary'),
      (x) => delete x.production.secrets.githubLogin,
      (x) => (x.production.secrets['secret-canary'] = 'unexpected'),
      (x) => (x.production.secrets = null),
    ]) {
      const input = globalThis.structuredClone(sample);
      change(input);
      await assert.rejects(
        run(input),
        (error) =>
          error.code === 1 &&
          error.stdout === '' &&
          !error.stderr.includes('secret-canary') &&
          /inventory/.test(error.stderr),
      );
    }
    await writeFile(inventory, '{secret-canary');
    await assert.rejects(
      execute(process.execPath, [checker, inventory]),
      (error) => error.code === 1 && !error.stderr.includes('secret-canary'),
    );
  });
});
