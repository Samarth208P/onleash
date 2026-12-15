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
  LEASH_AGENT_SEED: 'test-http-identity-seed',
  LEASH_SETUP_SECRET: 'test-setup-secret',
  LEASH_SIGNING_KEY: 'test-result-signing-key',
  GITHUB_APP_PRIVATE_KEY: 'test-app-signing-key',
  GITHUB_APP_CLIENT_SECRET: 'test-oauth-secret',
  LEASH_ORGANIZATION_KEY: 'test-organization-key',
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
