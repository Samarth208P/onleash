import { ApiError } from './errors.js';
import { type Database, rateLimit, sha256 } from './database.js';

export type WorkspaceRole = 'owner' | 'admin' | 'member';
type Principal = WorkspaceRole | 'integration';
const dashboard = ['owner', 'admin', 'integration'] as const;
const authorities = {
  'events.read': [...dashboard, 'member'],
  'events.manage': dashboard,
  'activity.read': dashboard,
  'connections.revoke': dashboard,
  'qualification.manage': dashboard,
  'members.manage': ['owner', 'admin'],
  'installation.manage': ['owner', 'admin'],
  'admins.manage': ['owner'],
  'ownership.transfer': ['owner'],
  'keys.rotate': ['owner'],
  'notifications.manage': ['owner'],
  'workspace.archive': ['owner'],
  'workspace.delete': ['owner'],
} as const satisfies Record<string, readonly Principal[]>;

// Agent consent is personal and never derives from a workspace role.
export type WorkspacePermission = keyof typeof authorities;
export function permits(role: Principal, permission: WorkspacePermission) {
  const allowed: readonly Principal[] = authorities[permission];
  return allowed.includes(role);
}

export type DashboardAuth = (
  header: string | undefined,
  permission: WorkspacePermission,
) => Promise<string>;

export function workspaceAccess(
  sql: Database,
  verifyKey: (header: string) => Promise<string>,
  limit: number,
) {
  async function resolve(header: string | undefined) {
    if (header?.startsWith('Bearer leash_')) {
      const id = await verifyKey(header);
      const [org] = await sql`SELECT name FROM organizations WHERE id=${id} AND NOT disabled`;
      if (org) return { id, name: String(org.name), role: 'integration' as const };
    }
    if (header && /^Bearer [A-Za-z0-9_-]{43}$/.test(header)) {
      const [session] = await sql<{ id: string; name: string; role: Principal }[]>`
        SELECT o.id,o.name,CASE WHEN s.integration_session THEN 'integration' ELSE m.role END AS role
        FROM platform_sessions s
        JOIN organizations o ON s.owner='org:' || o.id::text
        LEFT JOIN platform_sessions parent ON parent.id=s.parent_session_id
          AND parent.role='owner' AND parent.expires_at>now()
        LEFT JOIN platform_memberships m ON m.subject=parent.owner AND m.organization_id=o.id
        WHERE s.token_hash=${sha256(header.slice(7))} AND s.expires_at>now() AND NOT o.disabled
          AND (s.integration_session OR m.subject IS NOT NULL)`;
      if (session) return session;
    }
    throw new ApiError(401, 'unauthorized', 'Your organization session has expired');
  }
  async function authorize(header: string | undefined, permission: WorkspacePermission) {
    const workspace = await resolve(header);
    if (!permits(workspace.role, permission))
      throw new ApiError(403, 'denied', 'Your workspace role does not allow this operation.');
    await rateLimit(sql, `org:${workspace.id}`, limit);
    return workspace;
  }
  const authenticateDashboard: DashboardAuth = async (header, permission) =>
    (await authorize(header, permission)).id;
  return { authenticateDashboard, authorize };
}
