import { createServer } from 'node:http';
import { once } from 'node:events';
import { gzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { DefaultAgentCardResolver, ClientFactory } from '@a2a-js/sdk/client';
import { discover } from '../src/index.js';
it('separates declared skills from tasks and rejects cross-origin interfaces', async () => {
  const resolver = vi.spyOn(DefaultAgentCardResolver.prototype, 'resolve');
  const factory = vi.spyOn(ClientFactory.prototype, 'createFromAgentCard');
  const card = {
    name: 'Docs',
    skills: [{ name: 'Summarize' }],
    supportedInterfaces: [{ url: 'https://docs.example/agent' }],
  };
  const sendMessage = vi.fn();
  try {
    resolver.mockResolvedValue(card as never);
    factory.mockResolvedValue({ sendMessage } as never);
    const agent = await discover('https://docs.example');
    expect(agent.declaredSkills).toEqual(['Summarize']);
    expect(sendMessage).not.toHaveBeenCalled();
    await agent.send('Summarize');
    expect(sendMessage.mock.calls[0]![0].message.parts[0].content.value).toBe('Summarize');
    await expect(discover('https://other.example')).rejects.toThrow();
  } finally {
    vi.restoreAllMocks();
  }
});

it('bounds card reads and respects caller cancellation', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (_, init) => {
      expect(init?.redirect).toBe('error');
      init?.signal?.throwIfAborted();
      return new Response('x'.repeat(1024 * 1024 + 1));
    };
    await expect(discover('https://docs.example')).rejects.toThrow();
    await expect(discover('https://docs.example', AbortSignal.abort())).rejects.toThrow();
  } finally {
    globalThis.fetch = original;
  }
});

it('discovers a loopback fixture and sends an actual A2A v1 message', async () => {
  await expect(discover('http://remote.example')).rejects.toThrow();
  let origin = '',
    received = '';
  const server = createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.method === 'GET') {
      res.end(
        JSON.stringify({
          name: 'Local docs',
          description: 'Fixture',
          version: '1.0',
          supportedInterfaces: [
            { url: origin + '/rpc', protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
          ],
          capabilities: {},
          defaultInputModes: ['text/plain'],
          defaultOutputModes: ['text/plain'],
          skills: [{ id: 'read', name: 'Read', description: 'Read docs', tags: ['docs'] }],
        }),
      );
      return;
    }
    for await (const chunk of req) received += chunk;
    const rpc = JSON.parse(received);
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id,
        result: {
          message: { messageId: 'fixture', role: 'ROLE_AGENT', parts: [{ text: 'Read complete' }] },
        },
      }),
    );
  });
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('No local fixture');
    origin = 'http://127.0.0.1:' + address.port;
    const agent = await discover(origin);
    expect(agent.declaredSkills).toEqual(['Read']);
    const response = await agent.send('Read the docs');
    expect(JSON.parse(received).method).toBe('SendMessage');
    expect(JSON.stringify(response)).toContain('Read complete');
  } finally {
    server.close();
  }
});

it('handles malformed interfaces, redirects, gzipped responses, independent cards, timeouts and cancellation', async () => {
  const resolver = vi.spyOn(DefaultAgentCardResolver.prototype, 'resolve');
  try {
    for (const badInterfaces of [
      [],
      [{ url: 'not-a-url' }],
      [{ url: 'https://user:pass@docs.example/rpc' }],
      [{ url: 'https://other.example/rpc' }],
    ]) {
      resolver.mockResolvedValue({
        name: 'Bad',
        skills: [],
        supportedInterfaces: badInterfaces,
      } as never);
      await expect(discover('https://docs.example')).rejects.toThrow('Unexpected agent interface');
    }
  } finally {
    vi.restoreAllMocks();
  }

  let firstOrigin = '',
    secondOrigin = '';
  let firstCalls = 0,
    secondCalls = 0;
  let lastAuthSeen = '';
  const serverOne = createServer(async (req, res) => {
    if (req.url === '/redirect') {
      res.writeHead(302, { location: secondOrigin + '/.well-known/agent-card.json' });
      res.end();
      return;
    }
    if (req.url === '/slow') {
      await new Promise((r) => setTimeout(r, 400));
      res.end('{}');
      return;
    }
    if (req.method === 'GET') {
      const payload = gzipSync(
        JSON.stringify({
          name: 'Card One',
          description: 'JSON-RPC fixture',
          version: '1.0',
          supportedInterfaces: [
            { url: firstOrigin + '/rpc', protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
          ],
          capabilities: {},
          defaultInputModes: ['text/plain'],
          defaultOutputModes: ['text/plain'],
          skills: [{ id: 'summarize', name: 'Summarize', description: 'S', tags: ['docs'] }],
        }),
      );
      res.writeHead(200, {
        'content-type': 'application/json',
        'content-encoding': 'gzip',
        'content-length': String(payload.byteLength),
      });
      res.end(payload);
      return;
    }
    firstCalls += 1;
    lastAuthSeen = String(req.headers.authorization ?? '');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const rpc = JSON.parse(raw);
    if (raw.includes('SLOW')) {
      await new Promise((r) => setTimeout(r, 400));
    }
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id,
        result: {
          message: { messageId: 'one', role: 'ROLE_AGENT', parts: [{ text: 'Card One replied' }] },
        },
      }),
    );
  });

  const serverTwo = createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.method === 'GET') {
      res.end(
        JSON.stringify({
          name: 'Card Two',
          description: 'Independent fixture',
          version: '1.0',
          supportedInterfaces: [
            { url: secondOrigin + '/rpc', protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
          ],
          capabilities: {},
          defaultInputModes: ['text/plain'],
          defaultOutputModes: ['text/plain'],
          skills: [{ id: 'search', name: 'Search', description: 'Q', tags: ['search'] }],
        }),
      );
      return;
    }
    secondCalls += 1;
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const rpc = JSON.parse(raw);
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id,
        result: {
          message: { messageId: 'two', role: 'ROLE_AGENT', parts: [{ text: 'Card Two replied' }] },
        },
      }),
    );
  });

  serverOne.listen(0, '127.0.0.1');
  serverTwo.listen(0, '127.0.0.1');
  try {
    await Promise.all([once(serverOne, 'listening'), once(serverTwo, 'listening')]);
    const a1 = serverOne.address(),
      a2 = serverTwo.address();
    if (!a1 || typeof a1 === 'string' || !a2 || typeof a2 === 'string')
      throw Error('No local fixture');
    firstOrigin = 'http://127.0.0.1:' + a1.port;
    secondOrigin = 'http://127.0.0.1:' + a2.port;

    const [one, two] = await Promise.all([discover(firstOrigin), discover(secondOrigin)]);
    expect(one.declaredName).toBe('Card One');
    expect(one.declaredSkills).toEqual(['Summarize']);
    expect(two.declaredName).toBe('Card Two');
    expect(two.declaredSkills).toEqual(['Search']);
    // Declaration alone triggers no side effects or cross-card calls.
    expect(firstCalls).toBe(0);
    expect(secondCalls).toBe(0);

    // Timeout and cancellation during send() abort cleanly.
    await expect(one.send('SLOW timeout', AbortSignal.timeout(50))).rejects.toThrow();
    const controller = new AbortController();
    const pending = one.send('SLOW cancel', controller.signal);
    setTimeout(() => controller.abort(new Error('cancelled')), 30);
    await expect(pending).rejects.toThrow();

    // Subsequent calls remain isolated and carry no ambient authorization header.
    const r2 = await two.send('hello two');
    expect(JSON.stringify(r2)).toContain('Card Two replied');
    expect(secondCalls).toBe(1);
    const r1 = await one.send('hello one');
    expect(JSON.stringify(r1)).toContain('Card One replied');
    expect(lastAuthSeen).toBe('');

    // Redirects to another origin are refused during discovery.
    const redirectOriginal = globalThis.fetch;
    try {
      globalThis.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const mapped = url.includes('.well-known') ? firstOrigin + '/redirect' : url;
        return redirectOriginal(mapped, init);
      };
      await expect(discover(firstOrigin)).rejects.toThrow();
      // Timeout during discovery aborts cleanly.
      globalThis.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const mapped = url.includes('.well-known') ? firstOrigin + '/slow' : url;
        return redirectOriginal(mapped, init);
      };
      await expect(discover(firstOrigin, AbortSignal.timeout(50))).rejects.toThrow();
    } finally {
      globalThis.fetch = redirectOriginal;
    }
  } finally {
    serverOne.close();
    serverTwo.close();
  }
});
