import { plan } from './plan.js';
import { organizationInput } from '@leash/shared';
import type { FastifyInstance } from 'fastify';
import type { TransactionSql } from 'postgres';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { bearer, freshAccount } from './accounts.js';
import { sha256, type Database } from './database.js';
import { ApiError } from './errors.js';
import { permits, type WorkspaceRole } from './workspace-policy.js';

const uuid = z
  .string()
  .uuid()
  .transform((v) => v.toLowerCase());
const transfer = z.discriminatedUnion('action', [
  z.object({ action: z.literal('offer'), account: uuid }).strict(),
  z.object({ action: z.literal('accept'), id: uuid }).strict(),
  z.object({ action: z.literal('cancel'), id: uuid }).strict(),
  z.object({ action: z.literal('decline'), id: uuid }).strict(),
]);
const missing = () =>
  new ApiError(404, 'not_found', 'Workspace or transfer unavailable. Refresh your organizations.');
export async function reserveOwnership(tx: TransactionSql, subject: string) {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'organization:' + subject},0))`;
  if (
    (
      await tx`SELECT 1 FROM platform_memberships m JOIN organizations o ON o.id=m.organization_id WHERE o.archived_at IS NULL AND subject=${subject} AND role='owner' LIMIT 1 OFFSET ${plan.ownedWorkspaces - 1}`
    ).length
  )
    throw new ApiError(
      409,
      'organization_limit',
      'You can own up to ' + plan.ownedWorkspaces + ' workspaces. Open an existing workspace.',
    );
}

async function replaceKey(tx: TransactionSql, org: string, key?: string) {
  // The revoked marker cannot equal a SHA-256 credential digest.
  await tx`UPDATE organizations SET api_key_hash=${key ? sha256(key) : 'revoked:' + org} WHERE id=${org}`;
  await tx`DELETE FROM platform_sessions WHERE owner=${'org:' + org}`;
}

type Route = { Params: { id: string } };
type Member = { subject: string; role: WorkspaceRole; account: string };
export function registerOwnership(
  app: FastifyInstance,
  sql: Database,
  authenticate: (header?: string) => Promise<string>,
) {
  const base = '/v1/platform/organizations/:id';
  for (const kind of ['key', 'transfer', 'settings'] as const) {
    app.post<Route>(base + '/' + kind, async (request) => {
      const header = request.headers.authorization;
      const actor = await authenticate(header);
      const org = uuid.parse(request.params.id);
      const cmd =
        kind === 'settings'
          ? z
              .discriminatedUnion('action', [
                organizationInput.extend({ action: z.literal('rename') }).strict(),
                z.object({ action: z.literal('archive'), name: z.string() }).strict(),
              ])
              .parse(request.body)
          : kind === 'key'
            ? z
                .object({ action: z.enum(['rotate', 'revoke']).default('rotate') })
                .strict()
                .parse(request.body ?? {})
            : transfer.parse(request.body);
      return sql.begin(async (tx) => {
        // Use the same lock order as membership changes and account allocation.
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'team:' + org},0))`;
        const [workspace] =
          await tx`SELECT id,name FROM organizations WHERE id=${org} AND NOT disabled FOR UPDATE`;
        if (!workspace) throw missing();
        const members = await tx<
          Member[]
        >`SELECT m.subject,m.role,a.id AS account FROM platform_memberships m
 JOIN platform_accounts a ON a.subject=m.subject WHERE m.organization_id=${org}`;
        const self = members.find((m) => m.subject === actor);
        if (!self) throw missing();
        const audit = async (operation: string, target: string) => {
          await tx`INSERT INTO platform_team_history(organization_id,actor,operation,target,allowed) VALUES (${org},${actor},${operation},${target},true)`;
        };
        const fresh = () => freshAccount(tx, sha256(bearer(header)));
        if (cmd.action === 'archive' || cmd.action === 'rename') {
          if (!permits(self.role, 'workspace.archive')) throw missing();
          await fresh();
          if (cmd.action === 'rename') {
            await tx`UPDATE organizations SET name=${cmd.name} WHERE id=${org}`;
          } else {
            if (workspace.name !== cmd.name)
              throw new ApiError(
                409,
                'changed',
                'Workspace name changed. Refresh before archiving.',
              );
            await tx`UPDATE organizations SET disabled=true,archived_at=clock_timestamp() WHERE id=${org}`;
            await replaceKey(tx, org);
            // Setup authorization shares the workspace lock. Clear pending consent
            // before releasing the installation, in the same order as webhooks.
            await tx`DELETE FROM platform_github_setup WHERE organization_id=${org}`;
            await tx`UPDATE platform_github_bindings SET revoked_at=clock_timestamp()
              WHERE organization_id=${org} AND revoked_at IS NULL`;
            await tx`DELETE FROM platform_transfers WHERE organization_id=${org}`;
            await tx`UPDATE platform_invitations SET cancelled_at=clock_timestamp() WHERE organization_id=${org} AND accepted_at IS NULL AND cancelled_at IS NULL`;
            await tx`UPDATE outbox b SET state='dead',lease_token=NULL,lease_until=NULL FROM agent_requests r WHERE r.id=b.request_id AND r.organization_id=${org} AND b.state IN ('pending','delivering')`;
          }
          await audit('workspace_' + cmd.action, self.account);
          return { ok: true };
        }
        if (cmd.action === 'rotate' || cmd.action === 'revoke') {
          if (!permits(self.role, 'keys.rotate')) throw missing();
          await fresh();
          const key =
            cmd.action === 'rotate' ? 'leash_' + randomBytes(32).toString('base64url') : undefined;
          await replaceKey(tx, org, key);
          await audit('key_' + cmd.action, self.account);
          return key ? { api_key: key } : { revoked: true };
        }
        if (cmd.action === 'offer') {
          const recipient = members.find((m) => m.account === cmd.account);
          if (!permits(self.role, 'ownership.transfer') || !recipient || recipient.role === 'owner')
            throw missing();
          await fresh();
          await tx`DELETE FROM platform_transfers WHERE organization_id=${org} AND expires_at<=clock_timestamp()`;
          const [offer] = await tx`INSERT INTO platform_transfers(organization_id,sender,recipient)
 VALUES (${org},${actor},${recipient.subject}) ON CONFLICT DO NOTHING RETURNING id,expires_at`;
          if (!offer)
            throw new ApiError(
              409,
              'pending',
              'Cancel the existing offer before starting another.',
            );
          await audit('transfer_offer', recipient.account);
          return offer;
        }
        if (!('id' in cmd)) throw missing();
        const [offer] =
          await tx`SELECT sender,recipient FROM platform_transfers WHERE organization_id=${org} AND id=${cmd.id} AND expires_at>clock_timestamp()`;
        const sender = members.find((m) => m.subject === offer?.sender);
        const recipient = members.find((m) => m.subject === offer?.recipient);
        if (
          !sender ||
          !recipient ||
          sender.role !== 'owner' ||
          recipient.role === 'owner' ||
          self !== (cmd.action === 'cancel' ? sender : recipient)
        )
          throw missing();
        if (cmd.action === 'accept') await reserveOwnership(tx, actor);
        await fresh();
        const [consumed] =
          await tx`DELETE FROM platform_transfers WHERE organization_id=${org} AND id=${cmd.id} AND expires_at>clock_timestamp() RETURNING id`;
        if (!consumed) throw missing();
        if (cmd.action === 'accept') {
          await tx`UPDATE platform_memberships SET role=CASE WHEN subject=${actor} THEN 'owner' ELSE 'member' END
 WHERE organization_id=${org} AND subject IN (${actor},${sender.subject})`;
          await tx`UPDATE platform_invitations SET cancelled_at=clock_timestamp() WHERE organization_id=${org} AND issuer=${sender.subject} AND accepted_at IS NULL AND cancelled_at IS NULL`;
          await replaceKey(tx, org);
        }
        await audit('transfer_' + cmd.action, self === sender ? recipient.account : sender.account);
        return { ok: true };
      });
    });
  }
}
