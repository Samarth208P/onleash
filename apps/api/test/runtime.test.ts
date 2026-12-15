import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { attest, publicKey, summarize, type Job } from '@onleash/agent';
import { performRuntimeCheck } from '../src/services/runtime.js';
import type { OperationContext } from '../src/adapters.js';

afterEach(() => vi.unstubAllGlobals());
it.each(['valid', 'bad-signature', 'wrong-summary', 'wrong-commit'])(
  'qualifies only a matching signed README (%s)',
  async (variant) => {
    const sha = 'a'.repeat(40),
      seed = 'x'.repeat(32),
      requestId = randomUUID(),
      text = '# onleash\n\nReads the approved public repository.';
    const endpoint = 'https://runtime.example/agents/' + requestId;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.startsWith('https://api.github.com/'))
          return new Response(url.includes('/commits/') ? sha : text);
        expect(url).toBe(endpoint);
        const wire = JSON.parse(String(init.body)),
          job: Job = wire.params.message.parts[0].data;
        const summary = summarize(variant === 'wrong-commit' ? 'b'.repeat(40) : sha, text);
        if (variant === 'wrong-summary') summary.heading = 'False';
        const proof = attest(variant === 'bad-signature' ? 'y'.repeat(32) : seed, job, summary);
        return Response.json({
          jsonrpc: '2.0',
          id: wire.id,
          result: { kind: 'message', role: 'agent', parts: [{ kind: 'data', data: proof }] },
        });
      }),
    );
    const context: OperationContext = {
      requestId,
      organizationId: randomUUID(),
      operationId: 'op',
      signal: new AbortController().signal,
      input: {
        action: 'provision',
        reference: 'repo',
        checks: ['operator_consent', 'github_access', 'sample_task'],
        resource_scope: { repo: 'owner/project', permissions: ['contents:read'] },
        deadline: new Date(Date.now() + 3600000).toISOString(),
        template: 'github-research-v1',
        test_id: 'repo-summary-v1',
      },
    };
    const result = await performRuntimeCheck(
      endpoint,
      'z'.repeat(32),
      publicKey(seed, requestId),
      context,
      'sample_task',
    );
    expect(result.result).toBe(variant === 'valid' ? 'passed' : 'failed');
    if (variant === 'valid')
      expect(result.evidence).toContainEqual({
        kind: 'task_digest',
        ref: expect.stringMatching(/^0x[0-9a-f]{64}$/),
      });
  },
);

function probeContext(signal = new AbortController().signal): OperationContext {
  return {
    requestId: randomUUID(),
    organizationId: randomUUID(),
    operationId: 'op',
    signal,
    input: {
      action: 'provision',
      reference: 'repo',
      checks: ['operator_consent', 'runtime'],
      resource_scope: { repo: 'owner/project', permissions: ['contents:read'] },
      deadline: new Date(Date.now() + 3600000).toISOString(),
      template: 'github-research-v1',
      test_id: 'repo-summary-v1',
    },
  };
}

it.each([
  ['live', 'reachable'],
  ['refused', 'unreachable'],
  ['http-503', 'unreachable'],
] as const)('reports the runtime probe as reachable or unreachable (%s)', async (variant, want) => {
  const seed = 'x'.repeat(32),
    context = probeContext(),
    endpoint = 'https://runtime.example/agents/' + context.requestId;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      if (variant === 'refused') throw new TypeError('fetch failed');
      if (variant === 'http-503') return new Response('busy', { status: 503 });
      const wire = JSON.parse(String(init.body)),
        job: Job = wire.params.message.parts[0].data;
      return Response.json({
        jsonrpc: '2.0',
        id: wire.id,
        result: {
          kind: 'message',
          role: 'agent',
          parts: [{ kind: 'data', data: attest(seed, job, null) }],
        },
      });
    }),
  );
  const result = await performRuntimeCheck(
    endpoint,
    'z'.repeat(32),
    publicKey(seed, context.requestId),
    context,
    'runtime',
  );
  expect(result.result).toBe(want);
  expect(result.detail?.latency_ms).toEqual(expect.any(Number));
  if (variant === 'refused') expect(result.detail?.reason).toBe('connection_failed');
  if (variant === 'http-503')
    expect(result.detail).toMatchObject({ reason: 'http_error', http_status: 503 });
});

it('still throws when the operation itself is cancelled', async () => {
  const controller = new AbortController(),
    context = probeContext(controller.signal);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      controller.abort();
      throw new DOMException('aborted', 'AbortError');
    }),
  );
  await expect(
    performRuntimeCheck(
      'https://runtime.example/agents/' + context.requestId,
      'z'.repeat(32),
      publicKey('x'.repeat(32), context.requestId),
      context,
      'runtime',
    ),
  ).rejects.toThrow();
});

it('does not turn a failed sample task request into a runtime result', async () => {
  const context = probeContext();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.startsWith('https://api.github.com/')) return new Response('a'.repeat(40));
      throw new TypeError('fetch failed');
    }),
  );
  await expect(
    performRuntimeCheck(
      'https://runtime.example/agents/' + context.requestId,
      'z'.repeat(32),
      publicKey('x'.repeat(32), context.requestId),
      context,
      'sample_task',
    ),
  ).rejects.toThrow('fetch failed');
});
