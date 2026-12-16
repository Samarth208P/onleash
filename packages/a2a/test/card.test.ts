import { expect, it, vi } from 'vitest';
import { AgentCardResolver, ClientFactory } from '@a2a-js/sdk/client';
import { discover } from '../src/index.js';
it('separates declared skills from tasks and rejects cross-origin interfaces', async () => {
  const resolver = vi.spyOn(AgentCardResolver.default, 'resolve');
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
