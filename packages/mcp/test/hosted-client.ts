import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export async function inspectHostedTools(url: URL, token: string) {
  const client = new Client({ name: 'onleash-pilot', version: '1.0' });
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: 'Bearer ' + token } },
  });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const work = await client.callTool({ name: 'list_work', arguments: {} });
    return { tools: tools.map((t) => t.name), work };
  } finally {
    await client.close();
  }
}
