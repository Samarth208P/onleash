import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';

export async function checkFixtureClient(
  api: string,
  repo: string,
  credential: { connection_id: string; access_token: string },
  run: () => Promise<boolean>,
  revoke: () => Promise<void>,
) {
  const client = new Client({ name: 'onleash-fixture', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))],
    env: {
      ONLEASH_API: api,
      ONLEASH_CONNECTION_ID: credential.connection_id,
      ONLEASH_ACCESS_TOKEN: credential.access_token,
    },
  });
  const propose = () =>
    client.callTool({
      name: 'propose_github',
      arguments: {
        proposal: { action: 'github:issue', repo, issue: 1 },
        idempotency_key: randomUUID(),
      },
    });
  function outcome(reply: Awaited<ReturnType<typeof propose>>) {
    if (reply.isError || !Array.isArray(reply.content) || reply.content[0]?.type !== 'text')
      throw Error('Expected an MCP action result');
    return JSON.parse(reply.content[0].text);
  }
  try {
    await client.connect(transport);
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual([
      'action_status',
      'propose_github',
    ]);
    const action = outcome(await propose());
    expect(action.state).toBe('approved');
    const status = () => client.callTool({ name: 'action_status', arguments: { id: action.id } });
    expect(await run()).toBe(true);
    const verified = outcome(await status());
    expect(verified.state).toBe('verified');
    expect(verified.receipt?.url === 'https://github.com/' + repo + '/issues/1').toBe(true);
    await revoke();
    for (const response of [await status(), await propose()]) {
      expect(response.isError).toBe(true);
      expect(JSON.stringify(response).includes(credential.access_token)).toBe(false);
      expect(JSON.stringify(response).includes('Access unavailable')).toBe(true);
    }
  } finally {
    await client.close();
  }
  await expect(client.listTools()).rejects.toThrow();
}
