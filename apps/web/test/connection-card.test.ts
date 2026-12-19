import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { it, expect, vi } from 'vitest';
import { ConnectionCard } from '../src/features/agents/connection-card';
vi.mock('../src/app/platform/actions', () => ({ platformWrite: vi.fn() }));

it('keeps same-name grants distinct and shows the pairing boundary only for active access', () => {
  const card = (organization_id: string, id: string, active = true) =>
    renderToStaticMarkup(
      createElement(ConnectionCard, {
        audience: 'owner',
        refresh: async () => {},
        connection: {
          organization_id,
          id,
          active,
          organization_name: 'Studio',
          agent_name: 'Scout',
          event_name: 'Review',
          event_id: 'event',
          agent_id: 'agent',
          agent_endpoint: 'https://agent.example',
          agent_public_key: 'public',
          role: 'Reviewer',
          permissions: ['github:issue'],
          resource: 'github:acme/docs',
          used_calls: 0,
          max_calls: 3,
          expires_at: '2030-01-01',
          created_at: '2026-01-01',
          revoked_at: active ? null : '2026-02-02',
        },
      }),
    );
  const north = '523b111e-262a-4f5c-9a2f-3097d9e3368d';
  const south = '623b111e-262a-4f5c-9a2f-3097d9e3368d';
  const first = card(north, 'grant-one');
  expect(first).toContain(north);
  expect(first).not.toContain(south);
  expect(first).toContain('grant-one');
  expect(first).toContain('Revoke connection');
  expect(first).toContain('independent GitHub access');
  const second = card(south, 'grant-two', false);
  expect(second).toContain(south);
  expect(second).not.toContain(north);
  expect(second).not.toContain('Revoke connection');
  expect(second).not.toContain('Get MCP code');
});
