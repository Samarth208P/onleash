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
