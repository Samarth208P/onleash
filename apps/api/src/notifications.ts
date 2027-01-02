import { z } from 'zod';
import { type Database, sha256 } from './database.js';
import { ApiError } from './errors.js';
import { postWebhook } from './egress.js';

const topic = z.enum(['comments', 'executions']);
type Topic = z.infer<typeof topic>;
const targetSchema = z.object({
  host: z
    .string()
    .max(253)
    .regex(/^[a-z0-9.-]+$/),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
const changeSchema = z
  .object({
    organization_id: z.string().uuid(),
    topic,
    subscribe: z.boolean(),
    version: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
  })
  .strict();

function configuration(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const entries = JSON.parse(raw);
    if (entries && typeof entries === 'object' && !Array.isArray(entries)) return entries;
  } catch {
    // Never include secret URLs or parser excerpts in logs.
  }
  return {};
}

// Produce the API's public routing metadata offline in the worker environment.
export function notificationTargets() {
  const routes = Object.entries(configuration(process.env.ONLEASH_NOTIFICATION_WEBHOOKS));
  if (!routes.length) throw Error('Missing routes');
  return Object.fromEntries(
    routes.map(([id, raw]) => {
      if (
        !z.string().uuid().safeParse(id).success ||
        id !== id.toLowerCase() ||
        typeof raw !== 'string' ||
        !URL.canParse(raw) ||
        raw !== raw.trim()
      )
        throw Error('Invalid route');
      const url = new URL(raw);
      if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.port)
        throw Error('Invalid destination');
      return [id, targetSchema.parse({ host: url.hostname, digest: sha256(raw) })];
    }),
  );
}

function destination(org: string) {
  const parsed = targetSchema.safeParse(
    configuration(process.env.ONLEASH_NOTIFICATION_TARGETS)[org],
  );
  if (!parsed.success) return null;
  const { host, digest } = parsed.data;
  return { host, version: sha256(host + ':' + digest) };
}

export async function notificationSettings(sql: Database, org: string) {
  const target = destination(org);
  const rows = await sql<{ topic: Topic; target_hash: string }[]>`
    SELECT topic,target_hash FROM platform_notifications WHERE organization_id=${org}`;
  if (!target && !rows.length) return undefined;
  const state = (name: Topic) => {
    const row = rows.find((item) => item.topic === name);
    if (!row) return 'off';
    return row.target_hash === target?.version ? 'on' : 'changed';
  };
  return { target, comments: state('comments'), executions: state('executions') };
}

export async function changeNotification(
  sql: Database,
  org: string,
  header: string,
  body: unknown,
) {
  const change = changeSchema.parse(body);
  const target = destination(org);
  if (change.organization_id !== org)
    throw new ApiError(409, 'conflict', 'Workspace changed. Refresh before continuing.');
  if (change.subscribe && (!target || change.version !== target.version))
    throw new ApiError(409, 'conflict', 'Destination changed. Refresh and review it again.');
  await sql.begin(async (tx) => {
    // Serialize consent with transfer and archival. A previous owner cannot
    // recreate a subscription after the transfer trigger has removed it.
    const [owner] = await tx`SELECT m.role FROM platform_memberships m
      JOIN organizations o ON o.id=m.organization_id
      JOIN platform_sessions parent ON parent.owner=m.subject AND parent.role='owner'
      JOIN platform_sessions s ON s.parent_session_id=parent.id
      WHERE m.organization_id=${org} AND m.role='owner' AND NOT o.disabled
        AND s.owner='org:' || o.id::text AND s.role='organization' AND NOT s.integration_session
        AND s.token_hash=${sha256(header.slice(7))} AND s.expires_at>now() AND parent.expires_at>now()
      FOR UPDATE OF o,m`;
    if (!owner) throw new ApiError(403, 'denied', 'An active owner session is required.');
    if (!change.subscribe) {
      await tx`DELETE FROM platform_notifications WHERE organization_id=${org} AND topic=${change.topic}`;
      return;
    }
    if ((await tx`SELECT 1 WHERE workspace_suspended(${org})`).length)
      throw new ApiError(403, 'denied', 'Subscriptions are paused for this workspace.');
    await tx`INSERT INTO platform_notifications(organization_id,topic,target_hash)
      VALUES (${org},${change.topic},${change.version}) ON CONFLICT DO NOTHING`;
  });
  return { organization_id: org, notifications: await notificationSettings(sql, org) };
}

// The worker receives the private URLs. Only the reviewed URL and displayed
// hostname together match a subscription. No response body is retained.
export async function deliverNotification(sql: Database): Promise<boolean> {
  const routes = configuration(process.env.ONLEASH_NOTIFICATION_WEBHOOKS);
  const ids = Object.keys(routes).filter((id) => z.string().uuid().safeParse(id).success);
  if (!ids.length) return false;
  const [item] = await sql<
    {
      organization_id: string;
      topic: Topic;
      target_hash: string;
      delivery_id: string;
      attempts: number;
    }[]
  >`WITH due AS (
    SELECT n.organization_id,n.topic FROM platform_notifications n
    JOIN organizations o ON o.id=n.organization_id
    WHERE n.organization_id IN ${sql(ids)} AND NOT o.disabled AND n.delivery_id IS NOT NULL
      AND n.next_at<=now() AND n.expires_at>now() AND n.attempts<4
      AND NOT workspace_suspended(n.organization_id)
      AND NOT EXISTS (SELECT FROM (SELECT DISTINCT ON (scope) stopped FROM platform_dispatch_events
        WHERE scope IN ('global',n.organization_id::text) ORDER BY scope,sequence DESC) c WHERE stopped)
    ORDER BY n.next_at,n.organization_id,n.topic LIMIT 1 FOR UPDATE OF n SKIP LOCKED
  ) UPDATE platform_notifications n SET attempts=n.attempts+1,
    next_at=now()+interval '1 minute' * (1 << n.attempts)
    FROM due WHERE n.organization_id=due.organization_id AND n.topic=due.topic
    RETURNING n.organization_id,n.topic,n.target_hash,n.delivery_id,n.attempts`;
  if (!item) return false;
  const raw = routes[item.organization_id];
  if (
    typeof raw !== 'string' ||
    !URL.canParse(raw) ||
    sha256(new URL(raw).hostname + ':' + sha256(raw)) !== item.target_hash
  )
    throw Error('Notification destination does not match consent');
  const [active] = await sql`SELECT 1 FROM platform_notifications n
    WHERE n.organization_id=${item.organization_id} AND n.topic=${item.topic}
      AND n.delivery_id=${item.delivery_id} AND n.attempts=${item.attempts}
      AND n.expires_at>now() AND NOT workspace_suspended(n.organization_id)
      AND NOT EXISTS (SELECT FROM (SELECT DISTINCT ON (scope) stopped FROM platform_dispatch_events
        WHERE scope IN ('global',n.organization_id::text) ORDER BY scope,sequence DESC) c WHERE stopped)`;
  if (!active) return false;
  const status = await postWebhook(
    raw,
    JSON.stringify({
      event: 'daily_limit_reached',
      limit: item.topic,
    }),
    item.delivery_id,
  ).catch(() => 0);
  if (status < 200 || status >= 300) throw Error('Notification delivery failed');
  await sql`UPDATE platform_notifications SET delivery_id=NULL,expires_at=NULL,next_at=NULL,attempts=0
    WHERE organization_id=${item.organization_id} AND topic=${item.topic} AND delivery_id=${item.delivery_id}`;
  return true;
}
