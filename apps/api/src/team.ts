import {
  changeCustomRole,
  customRolesEnabled,
  listCustomRoles,
  roleCommands,
} from './custom-roles.js';
import { plan } from './plan.js';
import { githubSetupEnabled } from './github-setup.js';
import { pageOrder, pageOf } from './paging.js';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type Database, sha256 } from './database.js';
import { ApiError } from './errors.js';
import { permits, type WorkspaceRole } from './workspace-policy.js';

const id = z
  .string()
  .uuid()
  .transform((v) => v.toLowerCase());
const role = z.enum(['member', 'admin']);
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const command = z.discriminatedUnion('action', [
  ...roleCommands,
  z.object({ action: z.literal('disconnect_github'), binding: id }).strict(),
  z.object({ action: z.literal('invite'), account: id, role }),
  z.object({ action: z.literal('cancel'), invitation: id }),
  z.object({ action: z.literal('accept'), token }),
  z.object({ action: z.literal('preview'), token }),
  z.object({ action: z.literal('change'), account: id, role }),
  z.object({ action: z.literal('remove'), account: id }),
]);
const unavailable = () =>
  new ApiError(
    404,
    'unavailable',
    'Workspace or invitation unavailable. Check the account and link.',
  );
const path = '/v1/platform/organizations/:id/team';
const limit = plan.members;
type Route = { Params: { id: string } };
type Membership = { subject: string; role: WorkspaceRole; account: string };

export function registerTeam(
  app: FastifyInstance,
  sql: Database,
  authenticate: (header?: string, bucket?: 'roster') => Promise<string>,
) {
  app.get<Route>(path, async (request) => {
    const actor = await authenticate(request.headers.authorization, 'roster');
    const org = id.parse(request.params.id);
    return sql.begin(async (tx) => {
      const [self] = await tx<
        { role: WorkspaceRole; archived: boolean }[]
      >`SELECT m.role,o.archived_at IS NOT NULL AS archived FROM platform_memberships m JOIN organizations o ON o.id=m.organization_id
     WHERE m.organization_id=${org} AND m.subject=${actor} AND (NOT o.disabled OR (o.archived_at IS NOT NULL AND m.role='owner')) FOR SHARE OF o,m`;
      if (!self || !permits(self.role, 'members.manage')) throw unavailable();
      const history = await tx`WITH visible AS NOT MATERIALIZED (
        SELECT h.id,a.id AS actor,h.operation,h.target,h.allowed,h.created_at,h.role_change
        FROM platform_team_history h JOIN platform_accounts a ON a.subject=h.actor
        WHERE h.organization_id=${org}
      ) ${pageOrder(sql, request.query, 10)}`;
      return {
        archived: self.archived,
        ...(!self.archived && permits(self.role, 'installation.manage')
          ? {
              installation_limit: plan.installations,
              github_bindings: await tx`SELECT id,repository,allow_issues,allow_comments,
                  slot<=${plan.installations} AS available
                FROM platform_github_bindings WHERE organization_id=${org}
                  AND revoked_at IS NULL ORDER BY slot`,
            }
          : {}),
        ...(!self.archived && permits(self.role, 'installation.manage') && githubSetupEnabled()
          ? { github_setup: true }
          : {}),
        limit,
        role: self.role,
        ...(!self.archived && self.role === 'owner' && customRolesEnabled()
          ? { custom_roles: await listCustomRoles(tx, org) }
          : {}),
        history: pageOf(history, 10),
        members: self.archived
          ? []
          : await tx`SELECT a.id AS account,m.role,m.custom_role_id FROM platform_memberships m JOIN platform_accounts a ON a.subject=m.subject WHERE m.organization_id=${org} ORDER BY m.created_at`,
        invitations: self.archived
          ? []
          : await tx`SELECT id,recipient,role,expires_at FROM platform_invitations WHERE organization_id=${org}
       AND accepted_at IS NULL AND cancelled_at IS NULL AND expires_at>now() ORDER BY expires_at`,
      };
    });
  });
  app.post<Route>(path, async (request) => {
    const actor = await authenticate(request.headers.authorization);
    const org = id.parse(request.params.id);
    const input = command.parse(request.body);
    const result = await sql.begin(async (tx) => {
      // Serialize seat reservations, redemption and role changes before reading authority.
      // Share the organization row with workers that already hold a connection lock.
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'team:' + org},0))`;
      const [workspace] =
        await tx`SELECT name FROM organizations WHERE id=${org} AND NOT disabled FOR SHARE`;
      if (!workspace) throw unavailable();
      const members = await tx<
        Membership[]
      >`SELECT a.id AS account,m.role,m.subject FROM platform_memberships m
     JOIN platform_accounts a ON a.subject=m.subject WHERE m.organization_id=${org}`;
      const self = members.find((m) => m.subject === actor);
      const record = async (target: string, allowed: boolean) => {
        const operation = 'role' in input ? input.action + '_' + input.role : input.action;
        await tx`INSERT INTO platform_team_history(organization_id,actor,operation,target,allowed)
      VALUES (${org},${actor},${operation},${target},${allowed})`;
        return { allowed };
      };
      if (input.action === 'accept' || input.action === 'preview') {
        const [invitation] = await tx<
          { id: string; role: 'admin' | 'member'; recipient: string; issuer: string }[]
        >`
     SELECT i.id,i.role,i.recipient,i.issuer FROM platform_invitations i JOIN platform_accounts a ON a.id=i.recipient
     WHERE i.organization_id=${org} AND i.token_hash=${sha256(input.token)} AND a.subject=${actor}
       AND i.cancelled_at IS NULL AND i.accepted_at IS NULL AND i.expires_at>clock_timestamp()`;
        const issuer = members.find((m) => m.subject === invitation?.issuer);
        if (
          !invitation ||
          self ||
          !issuer ||
          !permits(issuer.role, invitation.role === 'admin' ? 'admins.manage' : 'members.manage')
        )
          throw unavailable();
        if (input.action === 'preview')
          return { allowed: true, name: workspace.name, role: invitation.role };
        if (members.length >= limit) throw unavailable();
        await tx`UPDATE platform_invitations SET accepted_at=clock_timestamp() WHERE id=${invitation.id}`;
        await tx`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${org},${actor},${invitation.role})`;
        await tx`DELETE FROM platform_removed_members WHERE organization_id=${org} AND subject=${actor}`;
        return record(invitation.recipient, true);
      }
      if (!self) throw unavailable();
      if (input.action === 'disconnect_github') {
        if (!permits(self.role, 'installation.manage')) return record(input.binding, false);
        // Clear pending setup for this exact installation before taking the
        // binding lock, in the same order as provider removal webhooks.
        await tx`DELETE FROM platform_github_setup s USING platform_github_bindings b
          WHERE b.organization_id=${org} AND b.id=${input.binding} AND b.revoked_at IS NULL
            AND s.organization_id=b.organization_id AND s.app_id=b.app_id
            AND s.installation_id=b.installation_id`;
        const [removed] = await tx`UPDATE platform_github_bindings SET revoked_at=clock_timestamp()
          WHERE id=${input.binding} AND organization_id=${org} AND revoked_at IS NULL RETURNING id`;
        return record(input.binding, !!removed);
      }
      if (
        input.action === 'create_role' ||
        input.action === 'edit_role' ||
        input.action === 'delete_role' ||
        input.action === 'assign_role'
      )
        return changeCustomRole(tx, org, actor, self.role === 'owner', input);
      const target = 'account' in input ? input.account : input.invitation;
      const denied = () => record(target, false);
      if (!permits(self.role, 'members.manage')) return denied();
      const adminAccess = permits(self.role, 'admins.manage');
      const pending = await tx<
        { id: string; role: string; recipient: string }[]
      >`SELECT id,role,recipient FROM platform_invitations WHERE organization_id=${org}
    AND accepted_at IS NULL AND cancelled_at IS NULL AND expires_at>clock_timestamp()`;
      if (input.action === 'cancel') {
        const invite = pending.find((i) => i.id === input.invitation);
        if (!invite || (invite.role === 'admin' && !adminAccess)) return denied();
        await tx`UPDATE platform_invitations SET cancelled_at=now() WHERE id=${target}`;
        return record(target, true);
      }
      const member = members.find((m) => m.account === target);
      if (input.action === 'invite') {
        if (input.role === 'admin' && !adminAccess) return denied();
        if (members.length + pending.length >= limit)
          throw new ApiError(409, 'team_full', 'All five seats are taken or reserved.');
        if (
          member ||
          pending.some((i) => i.recipient === target) ||
          !(await tx`SELECT id FROM platform_accounts WHERE id=${target} AND deleted_at IS NULL`)
            .length
        )
          throw new ApiError(
            409,
            'invalid_recipient',
            'Check the account ID, team and pending invitations.',
          );
        const secret = randomBytes(32).toString('base64url');
        await tx`INSERT INTO platform_invitations(organization_id,issuer,recipient,role,token_hash)
       VALUES (${org},${actor},${target},${input.role},${sha256(secret)})`;
        await record(target, true);
        return { allowed: true, token: secret };
      }
      // Ownership is immutable here, including for self-directed requests.
      if (
        !member ||
        member.role === 'owner' ||
        (!adminAccess && (member.role === 'admin' || input.action === 'change'))
      )
        return denied();
      if (input.action === 'remove') {
        await tx`DELETE FROM platform_memberships WHERE organization_id=${org} AND subject=${member.subject}`;
        await tx`INSERT INTO platform_removed_members(organization_id,subject) VALUES (${org},${member.subject})`;
        await tx`UPDATE platform_connections c SET revoked_at=clock_timestamp()
          FROM platform_agents a,platform_events e
          WHERE c.agent_id=a.id AND a.owner=${member.subject} AND e.id=c.event_id
            AND e.organization_id=${org} AND c.revoked_at IS NULL`;
        await tx`DELETE FROM platform_sessions s USING platform_sessions parent WHERE s.parent_session_id=parent.id
      AND s.owner=${'org:' + org} AND parent.owner=${member.subject}`;
      } else {
        if (input.role === member.role) return denied();
        await tx`UPDATE platform_memberships SET role=${input.role} WHERE organization_id=${org} AND subject=${member.subject}`;
      }
      if (member.role === 'admin')
        await tx`UPDATE platform_invitations SET cancelled_at=now() WHERE organization_id=${org}
      AND issuer=${member.subject} AND accepted_at IS NULL AND cancelled_at IS NULL`;
      return record(target, true);
    });
    if (!result.allowed)
      throw new ApiError(
        403,
        'denied',
        'This team change is unavailable. Check your role and refresh.',
      );
    return result;
  });
}
