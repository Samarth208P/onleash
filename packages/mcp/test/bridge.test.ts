import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { it, expect, vi } from 'vitest';
import { bridge } from '../src/index.js';
it('advertises only proposal and status and keeps errors out of tool output', async () => {
  const propose = vi.fn().mockRejectedValue(Error('secret'));
  const server = bridge({ propose, status: vi.fn() });
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  try {
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual([
      'action_status',
      'propose_github',
    ]);
    const proposal = { action: 'github:comment', repo: 'acme/docs', issue: 42, body: 'Test' };
    const response = await client.callTool({
      name: 'propose_github',
      arguments: { proposal, idempotency_key: 'example1' },
    });
    expect(propose).toHaveBeenCalledWith(proposal, 'example1');
    expect(response.isError).toBe(true);
    expect(JSON.stringify(response)).not.toContain('secret');
  } finally {
    await client.close();
    await server.close();
  }
});

it('negotiates a real stdio session without exposing owner controls', async () => {
  const client = new Client({ name: 'local-interop', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', fileURLToPath(new URL('../src/index.ts', import.meta.url))],
    env: {
      ONLEASH_API: 'http://127.0.0.1:1',
      ONLEASH_CONNECTION_ID: '77c38a7c-fa62-40b1-9928-012972b407bd',
      ONLEASH_ACCESS_TOKEN: 'x'.repeat(43),
    },
  });
  try {
    await client.connect(transport);
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual([
      'action_status',
      'propose_github',
    ]);
    const reply = await client.callTool({
      name: 'action_status',
      arguments: { id: '77c38a7c-fa62-40b1-9928-012972b407bd' },
    });
    expect(reply.isError).toBe(true);
    expect(JSON.stringify(reply)).not.toContain('x'.repeat(43));
  } finally {
    await client.close();
  }
}, 20000);
