import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import type { FastifyServerOptions } from 'fastify';
import { buildApp } from '../src/app.js';
import { connectDatabase, migrate } from '../src/database.js';

const routes = vi.hoisted(() => new Set<string>());
vi.mock(import('fastify'), async (original) => {
  const api = await original();
  const factory = (options: FastifyServerOptions) => {
    const app = api.default(options);
    app.addHook('onRoute', ({ method, url }) => {
      for (const verb of [method].flat()) if (verb !== 'HEAD') routes.add(verb + ' ' + url);
    });
    return app;
  };
  return { ...api, default: factory as typeof api.default };
});

const rows = readFileSync(new URL('../../../docs/route-permissions.md', import.meta.url), 'utf8')
  .split(/\r?\n/)
  .filter((line) => line.startsWith('| `'))
  .map((line) => {
    const [, route, principal, resource, probe] = line.split('|').map((cell) => cell.trim());
    const [method, path] = route!.slice(1, -1).split(' ');
    if (!principal || !resource || !probe || !path || (method !== 'GET' && method !== 'POST'))
      throw Error(line);
    return { method: method as 'GET' | 'POST', path, probe };
  });

const databaseUrl = process.env.TEST_DATABASE_URL;
const createApp = (sql: ReturnType<typeof connectDatabase>) =>
  buildApp({
    sql,
    publicUrl: 'https://example.test',
    setupSecret: 's'.repeat(40),
    githubLogin: { clientId: 'fixture', clientSecret: 'fixture' },
    signingKey: generateKeyPairSync('ed25519')
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
      .toString(),
  });

it('lists every registered operation exactly once in the permission review', async () => {
  const sql = connectDatabase('postgres://localhost/unused');
  const app = createApp(sql);
  try {
    await app.ready();
    expect(
      rows
        .filter((row) => row.probe === 'public')
        .map((row) => row.path)
        .sort(),
    ).toEqual([
      '/.well-known/leash-keys',
      '/.well-known/oauth-authorization-server',
      '/.well-known/oauth-protected-resource/mcp',
      '/health',
      '/ready',
      '/v1/platform/auth/passkeys/login/start',
      '/v1/platform/capabilities',
    ]);
    expect(rows.map((r) => r.method + ' ' + r.path).sort()).toEqual([...routes].sort());
  } finally {
    await app.close();
    await sql.end();
  }
});

const denials: Record<string, number> = {
  malformed: 400,
  unsupported: 405,
  anonymous: 401,
  setup: 404,
  'unknown-id': 404,
  challenge: 403,
  code: 403,
  mcp: 403,
  unsigned: 401,
};
const token = 'a'.repeat(43);
function body(path: string, id: string) {
  switch (path) {
    case '/v1/platform/auth/delete-account':
      return { expected_account: randomUUID(), confirm: true };
    case '/v1/platform/auth/profile-export':
      return { expected_account: randomUUID() };
    case '/v1/platform/auth/recovery':
      return { lost: 'wallet', expected_account: randomUUID() };
    case '/v1/platform/auth/challenge':
      return { link: true, address: '0x' + '1'.repeat(40) };
    case '/v1/platform/auth/github/start':
      return { link: true };
    case '/participant/:setupToken/approvals/:purpose/accept':
      return { signature: '0x' + '1'.repeat(130) };
    case '/v1/platform/auth/passkeys/remove':
      return { credential_id: 'absent' };
    case '/v1/platform/auth/passkeys/login/finish':
    case '/v1/platform/auth/passkeys/enroll/finish':
      return { id, response: { id: 'absent' } };
    case '/v1/platform/auth/github/verify':
      return { state: id, verifier: token, code: 'unused' };
    case '/v1/platform/auth/verify':
      return { challenge_id: id, signature: '0x' + '1'.repeat(130) };
    case '/v1/platform/mcp/exchange':
      return { code: token };
    case '/v1/platform/mcp/actions':
      return {
        connection_id: id,
        access_token: token,
        action: 'github:repo',
        repo: 'example/repo',
      };
    case '/v1/result-status':
      return { request_id: id, run_id: id, signature: 'a'.repeat(86) };
    default:
      return {};
  }
}
it.skipIf(!databaseUrl)(
  'denies absent credentials on every protected operation',
  async ({ onTestFinished }) => {
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    vi.stubEnv('ONLEASH_GITHUB_APP_ID', '123')
      .stubEnv('ONLEASH_GITHUB_WEBHOOK_SECRET', 's'.repeat(40))
      .stubEnv('ONLEASH_ACTIONS_ENABLED', 'true')
      .stubEnv('LEASH_EXTERNAL_WORKER', 'true');
    const schema = 'review_' + randomUUID().replaceAll('-', '');
    const sql = connectDatabase(databaseUrl!, schema);
    const app = createApp(sql);
    try {
      await sql`CREATE SCHEMA ${sql(schema)}`;
      await migrate(sql);
      for (const { method, path, probe } of rows) {
        if (probe === 'public') continue;
        const id = randomUUID();
        const url = path
          .replace(':tool', 'list_work')
          .replace(':setupToken', token)
          .replace(':purpose', 'publication')
          .replace(/:requestId|:id/g, id);
        const response = await app.inject({
          method,
          url,
          ...(method === 'POST' ? { payload: body(path, id) } : {}),
        });
        if (probe === 'signature') {
          expect(response.statusCode).toBe(200);
          expect(response.json()).toEqual({ current: false });
        } else {
          expect.soft(response.statusCode, method + ' ' + path).toBe(denials[probe]);
        }
      }
    } finally {
      await app.close();
      await sql`DROP SCHEMA IF EXISTS ${sql(schema)} CASCADE`;
      await sql.end();
    }
  },
  30000,
);
