import { it, expect } from 'vitest';
import { invitationPath, refusalFor } from '../src/features/agents/invitation';
it('preselects the new agent only for a single local workspace invitation', () => {
  const origin = 'https://example.test',
    agent = '74fc854d-db4a-4695-90aa-783f255fa273',
    id = '3e226571-0e00-48cf-b223-3e98ac047230';
  for (const key of ['session', 'event']) {
    const path = '/platform/connect?' + key + '=' + id;
    expect(invitationPath(origin + path, origin, agent)).toBe(path + '#agent=' + agent);
    for (const bad of [
      'https://another.test' + path,
      path + '&event=' + id,
      path + '#agent=' + id,
      path + '&redirect=elsewhere',
      path + 'x',
      '/platform?event=' + id,
    ])
      expect(invitationPath(bad, origin, agent)).toBeUndefined();
  }
});
it('explains which existing connections an invitation cannot renew', () => {
  const held = { role: 'Reader', revoked_at: null } as Parameters<typeof refusalFor>[0];
  expect(refusalFor({ ...held, revoked_at: '2026-01-01' }, 'session', 'Reader')).toMatch(/revoked/);
  expect(refusalFor(held, '', 'Reader')).toMatch(/already connected/);
  expect(refusalFor(held, 'session', 'Writer')).toMatch(/cannot change role/);
  expect(refusalFor(held, 'session', 'Reader')).toBe('');
});
