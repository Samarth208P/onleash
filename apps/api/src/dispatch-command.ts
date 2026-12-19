import { z } from 'zod';
import type { Database } from './database.js';

const scopeSchema = z.union([
  z.literal('global'),
  z
    .string()
    .uuid()
    .transform((s) => s.toLowerCase()),
]);
const args = z.union([
  z.tuple([z.enum(['status', 'stop']), scopeSchema]),
  z.tuple([z.literal('resume'), scopeSchema, z.string().uuid(), z.literal('--reviewed')]),
]);

// Scope changes and final write authorization use the same short-lived
// scheduler lock. Never hold this lock over a network call.
export async function dispatchCommand(sql: Database, argv: string[]) {
  const parsed = args.safeParse(argv);
  if (!parsed.success)
    throw Error(
      'Usage: dispatch status|stop <global|workspace-id> or dispatch resume <scope> <stop-id> --reviewed',
    );
  const [operation, scope, expected] = parsed.data;
  return sql.begin(async (tx) => {
    if (operation !== 'status') {
      const lock =
        await tx`SELECT singleton FROM platform_action_cursor WHERE singleton FOR UPDATE`;
      if (!lock.length) throw Error('Missing action scheduler cursor');
    }
    if (scope !== 'global' && !(await tx`SELECT id FROM organizations WHERE id=${scope}`).length)
      throw Error('Unknown workspace');
    const latest = async () => {
      const events = await tx<{ scope: string; id: string; stopped: boolean }[]>`
       SELECT DISTINCT ON (scope) scope,id,stopped FROM platform_dispatch_events
       WHERE scope IN ('global',${scope}) ORDER BY scope,sequence DESC`;
      const current = events.find((e) => e.scope === scope);
      return {
        scope,
        id: current?.id ?? null,
        stopped: current?.stopped ?? false,
        blocked: events.some((e) => e.stopped),
      };
    };
    const current = await latest();
    if (operation === 'status' || (operation === 'stop' && current.stopped)) return current;
    if (operation === 'resume') {
      if (!current.stopped || expected !== current.id)
        throw Error('A matching current stop ID is required');
      const active = await tx`SELECT 1 FROM platform_actions WHERE
       (state='unknown' OR (state='running' AND lease_token IS NOT NULL))
       ${scope === 'global' ? tx`` : tx`AND organization_id=${scope}`} LIMIT 1`;
      if (active.length)
        throw Error('Wait for active leases and uncertain writes to reconcile before resuming');
    }
    await tx`INSERT INTO platform_dispatch_events(scope,stopped,reviewed_stop)
     VALUES (${scope},${operation === 'stop'},${expected ?? null})`;
    return latest();
  });
}
