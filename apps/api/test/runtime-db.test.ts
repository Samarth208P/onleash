import { randomUUID, generateKeyPairSync } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { attest, publicKey, summarize, type Job } from '@onleash/agent';
import type { GithubAppApi } from '@onleash/github';
import { createRuntimeAdapters } from '../src/services/runtime.js';
import { buildApp } from '../src/app.js';
import { createAdapters } from '../src/integrations.js';
import { connectDatabase, createOrganization, migrate, type Database } from '../src/database.js';
import { sqlParticipantStore } from '../src/participant-store.js';
import type { OperationContext } from '../src/adapters.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!databaseUrl)('request-bound runtime adapter', () => {
  const schema = 'test_runtime_' + randomUUID().replaceAll('-', '');
  let admin: Database, sql: Database;
  beforeAll(async () => {
    admin = connectDatabase(databaseUrl!);
    await admin.unsafe('CREATE SCHEMA ' + schema);
    sql = connectDatabase(databaseUrl!, schema);
    await migrate(sql);
  });
  afterAll(async () => {
    await sql?.end();
    if (admin) {
      await admin.unsafe('DROP SCHEMA ' + schema + ' CASCADE');
      await admin.end();
    }
  });
  afterEach(() => vi.unstubAllGlobals());
  it('requires a current EOA consent, matching active installation and independently verified output', async () => {
    const org = await createOrganization(sql, 'Runtime demo');
    const config = {
      LEASH_RUNTIME_URL: 'https://runtime.example',
      LEASH_RUNTIME_SECRET: 'j'.repeat(32),
    };
    const app = buildApp({
      sql,
      signingKey: generateKeyPairSync('ed25519')
        .privateKey.export({ type: 'pkcs8', format: 'pem' })
        .toString(),
      publicUrl: 'https://api.example',
      setupSecret: 'k'.repeat(32),
      adapters: createAdapters({}, { sql }),
    });
    try {
      const input: OperationContext['input'] = {
        reference: 'Runtime qualification',
        action: 'provision',
        checks: ['operator_consent', 'github_access', 'sample_task', 'runtime'],
        resource_scope: { repo: 'example/research', permissions: ['contents:read'] },
        deadline: new Date(Date.now() + 3600000).toISOString(),
        template: 'github-research-v1',
        test_id: 'repo-summary-v1',
      };
      const created = await app.inject({
        method: 'POST',
        url: '/v1/agent-requests',
        headers: { authorization: 'Bearer ' + org.api_key, 'idempotency-key': randomUUID() },
        payload: input,
      });
      expect(created.statusCode).toBe(201);
      const { request_id, setup_url } = created.json<{ request_id: string; setup_url: string }>();
      const context: OperationContext = {
        requestId: request_id,
        organizationId: org.organization_id,
        input,
        operationId: 'test',
        signal: AbortSignal.timeout(15000),
      };
      const github: GithubAppApi = {
        getInstallation: vi.fn(async () => ({
          id: 7,
          suspended_at: null,
          permissions: { contents: 'read', metadata: 'read' },
          repository_selection: 'selected' as const,
          account: { login: 'example' },
        })),
        createRepoToken: vi.fn(async () => ({ token: 'test-token', expires_at: input.deadline })),
        readRepo: vi.fn(async () => undefined),
      };
      const runtime = createRuntimeAdapters(config, sql, github);
      const fetcher = vi.fn(async (url: string, init: RequestInit) => {
        const head = 'a'.repeat(40),
          text = '# Runtime\n\nA research agent that qualifies a bounded repository task.';
        if (url.includes('api.github.com'))
          return new Response(url.endsWith('/commits/HEAD') ? head : text);
        const endpoint = config.LEASH_RUNTIME_URL + '/agents/' + request_id,
          seed = 's'.repeat(32);
        if (url === endpoint + '/.well-known/agent-card.json')
          return Response.json({
            url: endpoint,
            protocolVersion: '0.3.0',
            leash_signing_key: publicKey(seed, request_id),
          });
        if (url !== endpoint) throw Error('Unexpected test fetch');
        const wire = JSON.parse(String(init.body)),
          job: Job = wire.params.message.parts[0].data;
        return Response.json({
          id: wire.id,
          jsonrpc: '2.0',
          result: {
            kind: 'message',
            role: 'agent',
            parts: [
              {
                kind: 'data',
                data: attest(seed, job, job.commit ? summarize(job.commit, text) : null),
              },
            ],
          },
        });
      });
      vi.stubGlobal('fetch', fetcher);
      await expect(runtime.provisionAgent!(context)).rejects.toThrow(/consent/);
      expect(fetcher).not.toHaveBeenCalled();
      const setup = new URL(setup_url).pathname,
        operator = privateKeyToAccount(generatePrivateKey());
      const info = (await app.inject({ url: setup })).json<{ consent_statement: string }>();
      const consent = await app.inject({
        method: 'POST',
        url: setup + '/consent',
        payload: {
          statement: info.consent_statement,
          signature: await operator.signMessage({ message: info.consent_statement }),
          operator: operator.address,
        },
      });
      expect(consent.statusCode).toBe(200);
      const agent = await runtime.provisionAgent!(context);
      expect(agent.id).toBe(request_id);
      expect((await runtime.check!({ ...context, agent, name: 'runtime' })).result).toBe(
        'reachable',
      );
      expect((await runtime.check!({ ...context, agent, name: 'sample_task' })).result).toBe(
        'unavailable',
      );
      await sqlParticipantStore(sql).saveInstallation({
        requestId: request_id,
        installationId: 7,
        githubUserId: 1,
        githubLogin: 'tester',
        repo: input.resource_scope.repo,
        permissions: { contents: 'read', metadata: 'read' },
        repositorySelection: 'selected',
        verifiedAt: new Date(),
      });
      expect((await runtime.check!({ ...context, agent, name: 'sample_task' })).result).toBe(
        'passed',
      );
      await sql`UPDATE consent_records SET revoked_at=now() WHERE request_id=${request_id}`;
      fetcher.mockClear();
      await expect(runtime.check!({ ...context, agent, name: 'sample_task' })).rejects.toThrow(
        /consent/,
      );
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});
