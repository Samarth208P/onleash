import { randomUUID } from 'node:crypto';
import { AgentCardResolver, ClientFactory } from '@a2a-js/sdk/client';
import { Role, SendMessageRequest } from '@a2a-js/sdk';

export async function discover(origin: string) {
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
  const card = await AgentCardResolver.default.resolve(origin);
  if (
    !card.supportedInterfaces.length ||
    card.supportedInterfaces.some((i) => {
      const target = new URL(i.url);
      return target.origin !== origin || !!target.username || !!target.password;
    })
  )
    throw Error('Unexpected agent interface');
  return {
    declaredName: card.name,
    declaredSkills: card.skills.map((s) => s.name),
    async send(text: string) {
      const client = await new ClientFactory().createFromAgentCard(card);
      return client.sendMessage(
        SendMessageRequest.fromJSON({
          message: { messageId: randomUUID(), role: Role.ROLE_USER, parts: [{ text }] },
        }),
      );
    },
  };
}
