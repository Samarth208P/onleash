import { customRolesEnabled } from './custom-roles.js';
import { ApiError } from './errors.js';
import { type Database, rateLimit, sha256 } from './database.js';

export type WorkspaceRole = 'owner' | 'admin' | 'member';
type Principal = WorkspaceRole | 'integration';
type Delegation = {
  name: string;
  manage_events: boolean;
  read_activity: boolean;
  revoke_connections: boolean;
};
type Resolved = { id: string; name: string; role: Principal; custom_role?: Delegation | null };

function delegated(workspace: Resolved, permission: WorkspacePermission) {
  if (workspace.role !== 'member' || !workspace.custom_role || !customRolesEnabled()) return false;
  const role = workspace.custom_role;
  switch (permission) {
    case 'events.manage':
      return role.manage_events === true;
    case 'activity.read':
      return role.read_activity === true;
    case 'connections.revoke':
      return role.read_activity === true && role.revoke_connections === true;
    default:
      return false;
  }
}

const dashboard = ['owner', 'admin', 'integration'] as const;
const authorities = {
  'events.read': [...dashboard, 'member'],
  'events.manage': dashboard,
  'activity.read': dashboard,
  'usage.read': dashboard,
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
  async function resolve(header: string | undefined): Promise<Resolved> {
    if (header?.startsWith('Bearer leash_')) {
      const id = await verifyKey(header);
      const [org] = await sql`SELECT name FROM organizations WHERE id=${id} AND NOT disabled`;
      if (org) return { id, name: String(org.name), role: 'integration' as const };
    }
    if (header && /^Bearer [A-Za-z0-9_-]{43}$/.test(header)) {
      const [session] = await sql<Resolved[]>`
        SELECT o.id,o.name,CASE WHEN s.integration_session THEN 'integration' ELSE m.role END AS role,
          CASE WHEN ${customRolesEnabled()} AND m.role='member' AND NOT s.integration_session
            AND cr.id IS NOT NULL THEN json_build_object(
              'name',cr.name,'manage_events',cr.manage_events,'read_activity',cr.read_activity,
              'revoke_connections',cr.revoke_connections) END AS custom_role
        FROM platform_sessions s
        JOIN organizations o ON s.owner='org:' || o.id::text
        LEFT JOIN platform_sessions parent ON parent.id=s.parent_session_id
          AND parent.role='owner' AND parent.expires_at>now()
        LEFT JOIN platform_memberships m ON m.subject=parent.owner AND m.organization_id=o.id
        LEFT JOIN platform_custom_roles cr ON cr.organization_id=m.organization_id AND cr.id=m.custom_role_id
        WHERE s.token_hash=${sha256(header.slice(7))} AND s.expires_at>now() AND NOT o.disabled
          AND (s.integration_session OR m.subject IS NOT NULL)`;
      if (session) return session;
    }
    throw new ApiError(401, 'unauthorized', 'Your organization session has expired');
  }
  async function authorize(header: string | undefined, permission: WorkspacePermission) {
    const workspace = await resolve(header);
    if (!permits(workspace.role, permission) && !delegated(workspace, permission))
      throw new ApiError(403, 'denied', 'Your workspace role does not allow this operation.');
    await rateLimit(sql, `org:${workspace.id}`, limit);
    return workspace;
  }
  const authenticateDashboard: DashboardAuth = async (header, permission) =>
    (await authorize(header, permission)).id;
  return { authenticateDashboard, authorize };
}
