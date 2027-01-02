import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const key = generateKeyPairSync('ed25519')
  .privateKey.export({ format: 'pem', type: 'pkcs8' })
  .toString();
const base = { DATABASE_URL: 'postgres://localhost/leash', LEASH_SETUP_SECRET: 's'.repeat(32) };
describe('deployment secret sources', () => {
  it.each([
    'http://dashboard.example',
    'https://user@dashboard.example',
    'https://dashboard.example/auth',
    'https://dashboard.example?redirect=other',
    'https://dashboard.example#login',
    'https://dashboard.example/',
    'http://localhost.example',
    'file:///tmp/dashboard',
    'null',
  ])('rejects a noncanonical GitHub web origin %s', async (origin) => {
    await expect(
      loadConfig({ ...base, LEASH_SIGNING_KEY: key, GITHUB_LOGIN_WEB_ORIGIN: origin }),
    ).rejects.toThrow('GITHUB_LOGIN_WEB_ORIGIN');
  });
  it.each(['https://dashboard.example', 'http://localhost:3000', 'http://127.0.0.1:3000'])(
    'accepts an exact callback origin %s',
    async (origin) => {
      const config = await loadConfig({
        ...base,
        LEASH_SIGNING_KEY: key,
        GITHUB_LOGIN_WEB_ORIGIN: origin,
      });
      expect(config.GITHUB_LOGIN_WEB_ORIGIN).toBe(origin);
    },
  );
  it('loads a literal multiline signing key without filesystem access', async () => {
    const config = await loadConfig({ ...base, LEASH_SIGNING_KEY: key });
    expect(config.signingKey).toBe(key);
  });
  it('rejects incomplete login and action settings before claiming work', async () => {
    const env = { ...base, LEASH_SIGNING_KEY: key };
    await expect(loadConfig({ ...env, GITHUB_LOGIN_CLIENT_ID: 'test' })).rejects.toThrow(
      'both GitHub',
    );
    await expect(loadConfig({ ...env, ONLEASH_ACTIONS_ENABLED: 'true' })).rejects.toThrow(
      'binding',
    );
    const bound = {
      ...env,
      ONLEASH_ACTIONS_ENABLED: 'true',
      ONLEASH_GITHUB_APP_ID: '1',
    };
    await expect(loadConfig({ ...bound, ONLEASH_GITHUB_PRIVATE_KEY: key })).rejects.toThrow(
      'RSA private key',
    );
    await expect(loadConfig({ ...bound, LEASH_EXTERNAL_WORKER: 'true' })).resolves.toBeDefined();
  });
  it('preserves local key-file loading', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'leash-config-'));
    try {
      const path = join(dir, 'sign.pem');
      await writeFile(path, key);
      expect((await loadConfig({ ...base, LEASH_SIGNING_KEY_FILE: path })).signingKey).toBe(key);
    } finally {
      await rm(dir, { recursive: true });
    }
  });
  it('rejects missing or ambiguous signing sources', async () => {
    await expect(loadConfig(base)).rejects.toThrow('exactly one');
    await expect(
      loadConfig({ ...base, LEASH_SIGNING_KEY: key, LEASH_SIGNING_KEY_FILE: 'unused' }),
    ).rejects.toThrow('exactly one');
  });
  it('requires a complete GitHub configuration and rejects ambiguous key sources', async () => {
    const env = {
      ...base,
      LEASH_SIGNING_KEY: key,
      GITHUB_APP_ID: '123',
      GITHUB_APP_PRIVATE_KEY: key,
      LEASH_GITHUB_STATE_SECRET: 'g'.repeat(32),
    };
    expect((await loadConfig(env)).githubPrivateKey).toBe(key);
    await expect(loadConfig({ ...env, LEASH_GITHUB_STATE_SECRET: '' })).rejects.toThrow('together');
    await expect(loadConfig({ ...env, GITHUB_APP_PRIVATE_KEY_FILE: 'unused' })).rejects.toThrow(
      'only one',
    );
  });
});
