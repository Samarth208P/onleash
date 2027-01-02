import type { TransactionSql } from 'postgres';
import { z } from 'zod';
import { jsonValue } from './database.js';
import { ApiError } from './errors.js';

export const customRolesEnabled = () => process.env.ONLEASH_CUSTOM_ROLES === 'true';

const id = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());
const definition = {
  name: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/),
  manage_events: z.boolean(),
  read_activity: z.boolean(),
  revoke_connections: z.boolean(),
};
export const roleCommands = [
  z.object({ action: z.literal('create_role'), ...definition }).strict(),
  z.object({ action: z.literal('edit_role'), id, revision: id, ...definition }).strict(),
  z.object({ action: z.literal('delete_role'), id, revision: id }).strict(),
  z
    .object({
      action: z.literal('assign_role'),
      account: id,
      previous: id.nullable(),
      id: id.nullable(),
      revision: id.nullable(),
    })
    .strict(),
] as const;

type Command = z.infer<(typeof roleCommands)[number]>;
type Definition = {
  id: string;
  revision: string;
  name: string;
  manage_events: boolean;
  read_activity: boolean;
  revoke_connections: boolean;
};

export function listCustomRoles(tx: TransactionSql, org: string) {
  return tx<Definition[]>`SELECT id,revision,name,manage_events,read_activity,revoke_connections
    FROM platform_custom_roles WHERE organization_id=${org} ORDER BY lower(name),id`;
}

// Called under the same workspace lock as team changes and ownership transfer.
export async function changeCustomRole(
  tx: TransactionSql,
  org: string,
  actor: string,
  owner: boolean,
  input: Command,
) {
  const target =
    input.action === 'assign_role'
      ? input.account
      : input.action === 'create_role'
        ? org
        : input.id;
  async function record(allowed: boolean, before: Definition | null, after: Definition | null) {
    const subject = input.action === 'create_role' && after ? after.id : target;
    await tx`INSERT INTO platform_team_history(organization_id,actor,operation,target,allowed,role_change)
      VALUES (${org},${actor},${input.action},${subject},${allowed},
        ${allowed ? tx.json(jsonValue({ before, after })) : null})`;
    return { allowed };
  }
  if (!owner || !customRolesEnabled()) return record(false, null, null);
  const roles = await listCustomRoles(tx, org);
  const current = input.action === 'create_role' ? null : roles.find((r) => r.id === input.id);
  if (
    input.action !== 'create_role' &&
    ((input.id !== null && !current) || (current?.revision ?? null) !== input.revision)
  )
    throw new ApiError(409, 'conflict', 'This role changed. Refresh the team before continuing.');

  if (input.action === 'assign_role') {
    const [member] = await tx`UPDATE platform_memberships m SET custom_role_id=${input.id}
      FROM platform_accounts a WHERE m.organization_id=${org} AND m.subject=a.subject
      AND m.role='member' AND a.id=${input.account} AND a.deleted_at IS NULL
      AND m.custom_role_id IS NOT DISTINCT FROM ${input.previous}::uuid RETURNING m.subject`;
    if (!member) return record(false, null, null);
    const previous = roles.find((r) => r.id === input.previous);
    return record(true, previous ?? null, current ?? null);
  }
  if (input.action === 'delete_role') {
    await tx`DELETE FROM platform_custom_roles WHERE organization_id=${org} AND id=${input.id}`;
    return record(true, current!, null);
  }
  if (input.revoke_connections && !input.read_activity)
    throw new ApiError(400, 'invalid_role', 'Revoking connections requires activity access.');
  if (
    /^(owner|member|admin|integration)$/i.test(input.name) ||
    roles.some((r) => r.id !== current?.id && r.name.toLowerCase() === input.name.toLowerCase())
  )
    throw new ApiError(409, 'conflict', 'Choose a unique role name.');
  if (!current && roles.length >= 20)
    throw new ApiError(409, 'conflict', 'This workspace already has 20 custom roles.');
  const [updated] = current
    ? await tx<Definition[]>`UPDATE platform_custom_roles SET name=${input.name},
        manage_events=${input.manage_events},read_activity=${input.read_activity},
        revoke_connections=${input.revoke_connections},revision=gen_random_uuid()
        WHERE organization_id=${org} AND id=${current.id}
        RETURNING id,revision,name,manage_events,read_activity,revoke_connections`
    : await tx<Definition[]>`INSERT INTO platform_custom_roles
        (organization_id,name,manage_events,read_activity,revoke_connections)
        VALUES (${org},${input.name},${input.manage_events},${input.read_activity},${input.revoke_connections})
        RETURNING id,revision,name,manage_events,read_activity,revoke_connections`;
  return record(true, current ?? null, updated!);
}
