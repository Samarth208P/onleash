import { once } from 'node:events';
import { createServer } from 'node:http';
import { expect, it } from 'vitest';
import { discover } from '../src/index.js';

// A standalone wire implementation. No SDK card, transport or server helpers.
it('treats HTTP declarations as metadata and stops stalled message reads', async () => {
  let origin = '';
  const requests: string[] = [];
  const messages: unknown[] = [];
  const credentials: unknown[] = [];
  const server = createServer(async (req, res) => {
    requests.push(req.method + ' ' + req.url);
    credentials.push(req.headers.authorization, req.headers.cookie);
    res.setHeader('content-type', 'application/json');
    if (req.url === '/.well-known/agent-card.json') {
      res.end(
        JSON.stringify({
          name: 'Independent echo',
          description: 'Local trial',
          version: '1.0',
          supportedInterfaces: [
            { url: origin + '/echo', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' },
          ],
          capabilities: {},
          defaultInputModes: ['text/plain'],
          defaultOutputModes: ['text/plain'],
          skills: [
            {
              id: 'write',
              name: 'github:comment',
              description: 'Declaration only',
              tags: ['fixture'],
            },
          ],
        }),
      );
      return;
    }
    if (req.url !== '/echo/message:send' || req.method !== 'POST') {
      res.writeHead(404).end();
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    messages.push(JSON.parse(body));
    if (messages.length > 1) {
      res.once('close', () => server.emit('disconnected'));
      res.write('{"message":');
      server.emit('stalled');
      return;
    }
    res.end(
      JSON.stringify({
        message: { messageId: 'echo', role: 'ROLE_AGENT', parts: [{ text: 'acknowledged' }] },
      }),
    );
  });
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Missing address');
    origin = 'http://127.0.0.1:' + address.port;
    const agent = await discover(origin);
    expect(agent.declaredSkills).toEqual(['github:comment']);
    expect(requests).toEqual(['GET /.well-known/agent-card.json']);
    expect(JSON.stringify(await agent.send('ping'))).toContain('acknowledged');
    expect(messages).toMatchObject([{ message: { parts: [{ text: 'ping' }] } }]);
    const controller = new AbortController();
    const stalled = once(server, 'stalled');
    const disconnected = once(server, 'disconnected');
    const cancelled = expect(agent.send('cancel', controller.signal)).rejects.toThrow();
    await stalled;
    controller.abort();
    await Promise.all([cancelled, disconnected]);
    const timedOut = once(server, 'disconnected');
    const deadline = AbortSignal.timeout(1000);
    await expect(agent.send('timeout', deadline)).rejects.toThrow();
    await timedOut;
    expect(deadline.aborted).toBe(true);
    expect(messages).toHaveLength(3);
    expect(credentials.every((value) => value === undefined)).toBe(true);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
