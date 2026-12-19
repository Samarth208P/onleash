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
