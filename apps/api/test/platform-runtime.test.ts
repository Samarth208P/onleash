import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { researchFixture as fixture } from './research-fixture-v1.js';
import { publicKey } from '@leash/agent';
import { createRuntime } from '../../../packages/agent/src/server.js';
import {
  createPlatformRuntime,
  type PlatformRuntime,
  type ResearchJobContext,
} from '../src/services/platform-runtime.js';

const actualFetch = globalThis.fetch;
const { commit, repository, source, evaluation, expected } = fixture;
afterEach(() => vi.unstubAllGlobals());

/** Only GitHub is replaced; cards, HMAC jobs and signed replies cross a real HTTP listener. */
async function withRuntime(
  run: (context: {
    runtime: PlatformRuntime;
    job: ResearchJobContext;
    fetcher: ReturnType<typeof githubFixture>;
    rotateIdentity: () => void;
  }) => Promise<void>,
  agentSource: string = source,
) {
  const options = {
    origin: 'http://127.0.0.1',
    seed: 's'.repeat(32),
    secret: 'j'.repeat(32),
  };
  const server = createRuntime(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  options.origin += ':' + (server.address() as AddressInfo).port;
  const fetcher = githubFixture(options.origin, agentSource);
  vi.stubGlobal('fetch', fetcher);
  try {
    const runtime = createPlatformRuntime({
      LEASH_RUNTIME_URL: options.origin,
      LEASH_RUNTIME_SECRET: options.secret,
    })!;
    const id = randomUUID();
    const registration = await runtime.provision(id, AbortSignal.timeout(5000));
    expect(registration).toEqual({
      endpoint: `${options.origin}/agents/${id}`,
      public_key: publicKey(options.seed, id),
    });
    const job: ResearchJobContext = {
      ...registration,
      id: randomUUID(),
      agent_id: id,
      organization_id: randomUUID(),
      repo: repository,
      expires_at: new Date(Date.now() + 60000),
    };
    await run({
      runtime,
      job,
      fetcher,
      rotateIdentity: () => {
        options.seed = 't'.repeat(32);
      },
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function githubFixture(origin: string, agentSource: string) {
  let readmeReads = 0;
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === `https://api.github.com/repos/${repository}/commits/HEAD`)
      return new Response(commit);
    if (url === `https://api.github.com/repos/${repository}/readme?ref=${commit}`) {
      readmeReads++;
      return new Response(readmeReads === 1 ? agentSource : source);
    }
    if (new URL(url).origin !== origin) throw new Error('Unexpected upstream destination');
    return actualFetch(input, init);
  });
}

describe('managed platform runtime over HTTP', () => {
  it('proves the real agent key and qualifies a signed pinned-commit result with independent source reads', async () => {
    await withRuntime(async ({ runtime, job, fetcher }) => {
      const outcome = await runtime.execute(job, AbortSignal.timeout(5000));
      expect(outcome).toMatchObject({
        result: expected.result,
        method: expected.method,
        detail: {
          rubric: 'repo-summary-v1',
          evaluation,
          proof: {
            job: { request_id: job.agent_id, repo: repository, commit },
            summary: expected.summary,
          },
        },
      });
      expect(outcome.evidence).toContainEqual({
        kind: 'task_digest',
        ref: expect.stringMatching(/^0x[0-9a-f]{64}$/),
      });
      const readmeRequests = fetcher.mock.calls.filter(([input]) =>
        String(input).includes('/readme?ref='),
      );
      expect(readmeRequests).toHaveLength(2);
      expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2); // Registration challenge and research operation.
    });
  });

  it.each(['other-origin', 'other-agent'] as const)(
    'refuses %s endpoints before sending any credential or upstream request',
    async (variant) => {
      await withRuntime(async ({ runtime, job, fetcher }) => {
        fetcher.mockClear();
        const endpoint =
          variant === 'other-origin'
            ? 'https://untrusted.example/agents/' + job.agent_id
            : job.endpoint.replace(job.agent_id, randomUUID());
        await expect(
          runtime.execute({ ...job, endpoint }, AbortSignal.timeout(5000)),
        ).rejects.toThrow('Managed endpoint mismatch');
        expect(fetcher).not.toHaveBeenCalled();
      });
    },
  );

  it('rejects a runtime identity that changed after the persisted registration proof', async () => {
    await withRuntime(async ({ runtime, job, rotateIdentity }) => {
      rotateIdentity();
      expect(await runtime.execute(job, AbortSignal.timeout(5000))).toMatchObject({
        result: 'failed',
        method: 'ed25519_runtime',
        detail: { reason: 'invalid_agent_response' },
      });
    });
  });

  it.each(fixture.mismatches)('rejects a signed result with $name', async ({ agentSource }) => {
    await withRuntime(async ({ runtime, job }) => {
      const outcome = await runtime.execute(job, AbortSignal.timeout(5000));
      expect(outcome).toMatchObject(fixture.rejected);
      expect(outcome.detail).toEqual({ ...fixture.rejected.detail, evaluation });
    }, agentSource);
  });
});
