import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { pathToFileURL } from 'node:url';
import { integration, proposal, type Outcome } from '@leash/sdk';
import { z } from 'zod';

type Connection = ReturnType<ReturnType<typeof integration>['connect']>;
async function result(request: () => Promise<Outcome>) {
  try {
    return { content: [{ type: 'text' as const, text: JSON.stringify(await request()) }] };
  } catch {
    return {
      isError: true,
      content: [
        {
          type: 'text' as const,
          text: 'Request unavailable. Check pairing, permission, expiry and idempotency key.',
        },
      ],
    };
  }
}
export function bridge(connection: Pick<Connection, 'propose' | 'status'>) {
  const server = new McpServer({ name: 'onleash', version: '0.1.0' });
  server.registerTool(
    'propose_github',
    {
      description:
        'Request a granted GitHub read or propose one issue comment for owner review. Reuse the same key for retries.',
      inputSchema: { proposal, idempotency_key: z.string().regex(/^[A-Za-z0-9_.:-]{8,128}$/) },
    },
    async (input) => result(() => connection.propose(input.proposal, input.idempotency_key)),
  );
  server.registerTool(
    'action_status',
    {
      description: 'Check an action on this connection. Only verified indicates completion.',
      inputSchema: { id: z.string().uuid() },
    },
    async (input) => result(() => connection.status(input.id)),
  );
  return server;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const required = (name: string) => {
    const v = process.env['ONLEASH_' + name];
    if (!v) throw Error('Missing ONLEASH_' + name);
    return v;
  };
  const client = integration(required('API'));
  const connection = client.connect({
    connection_id: required('CONNECTION_ID'),
    access_token: required('ACCESS_TOKEN'),
  });
  await bridge(connection).connect(new StdioServerTransport());
}
