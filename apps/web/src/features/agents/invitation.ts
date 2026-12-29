import type { PlatformConnection } from '@leash/shared';
import { z } from 'zod';

// Only navigate to a local consent page. Discard arbitrary redirects and credentials.
export function invitationPath(value: string, origin: string, agent: string) {
  if (!URL.canParse(value, origin) || !z.string().uuid().safeParse(agent).success) return;
  const url = new URL(value, origin);
  if (
    url.origin !== origin ||
    url.username ||
    url.password ||
    url.pathname !== '/platform/connect' ||
    url.hash
  )
    return;
  const entries = Array.from(url.searchParams);
  const entry = entries[0];
  if (
    entries.length !== 1 ||
    !entry ||
    !['event', 'session'].includes(entry[0]) ||
    !z.string().uuid().safeParse(entry[1]).success
  )
    return;
  return '/platform/connect?' + entry[0] + '=' + entry[1] + '#agent=' + agent;
}

/** Why the API will not connect this agent again, or an empty string when it will. */
export function refusalFor(existing: PlatformConnection, sessionId: string, role: string) {
  if (existing.revoked_at)
    return 'had its access to this event revoked, and that is permanent. Choose another agent, or ask the organization for a new event.';
  if (!sessionId) return 'is already connected to this event. You can manage it in your workspace.';
  if (existing.role !== role)
    return `is already connected as ${existing.role}, and a connection cannot change role.`;
  return '';
}
