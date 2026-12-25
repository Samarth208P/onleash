import { randomUUID } from 'node:crypto';
import {
  DefaultAgentCardResolver,
  ClientFactory,
  ClientFactoryOptions,
  JsonRpcTransportFactory,
  RestTransportFactory,
} from '@a2a-js/sdk/client';
import { Role, SendMessageRequest } from '@a2a-js/sdk';

// Non-streaming discovery and SendMessage responses only.
function transport(origin: string, signal?: AbortSignal): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== origin) throw Error('Unexpected agent origin');
    const signals = [AbortSignal.timeout(15000)];
    if (signal) signals.push(signal);
    if (init?.signal) signals.push(init.signal);
    if (input instanceof Request) signals.push(input.signal);
    const response = await fetch(input, {
      ...init,
      signal: AbortSignal.any(signals),
      redirect: 'error',
    });
    const reader = response.body?.getReader();
    if (!reader) return response;
    const buffers: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 1024 * 1024) throw Error('Agent response too large');
        buffers.push(chunk.value);
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    }
    const headers = new Headers(response.headers);
    // fetch() already decompresses the body stream; stale framing headers break decoding.
    headers.delete('content-encoding');
    headers.delete('content-length');
    return new Response(Buffer.concat(buffers), {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}

export async function discover(origin: string, signal?: AbortSignal) {
  const endpoint = new URL(origin);
  if (
    !(
      endpoint.protocol === 'https:' ||
      (endpoint.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname))
    ) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.origin !== origin
  )
    throw Error('Expected trusted HTTPS origin');
  const card = await new DefaultAgentCardResolver({ fetchImpl: transport(origin, signal) }).resolve(
    origin,
  );
  if (
    !Array.isArray(card.supportedInterfaces) ||
    !card.supportedInterfaces.length ||
    card.supportedInterfaces.some((i) => {
      try {
        const target = new URL(i.url);
        return target.origin !== origin || !!target.username || !!target.password;
      } catch {
        return true;
      }
    })
  )
    throw Error('Unexpected agent interface');
  return {
    declaredName: card.name,
    declaredSkills: card.skills.map((s) => s.name),
    async send(text: string, signal?: AbortSignal) {
      const fetchImpl = transport(origin, signal);
      const client = await new ClientFactory(
        ClientFactoryOptions.createFrom(ClientFactoryOptions.default, {
          transports: [
            new JsonRpcTransportFactory({ fetchImpl }),
            new RestTransportFactory({ fetchImpl }),
          ],
        }),
      ).createFromAgentCard(card);
      return client.sendMessage(
        SendMessageRequest.fromJSON({
          message: { messageId: randomUUID(), role: Role.ROLE_USER, parts: [{ text }] },
        }),
      );
    },
  };
}
