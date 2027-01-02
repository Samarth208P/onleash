import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type Database, sha256, jsonValue } from './database.js';
import { ApiError } from './errors.js';
import type { SiteSender, Site } from './site-handler.js';

export const uuid = z.string().uuid();
export function ensure(value: unknown, message = 'Access denied', status = 403): asserts value {
  if (!value) throw new ApiError(status, 'website_error', message);
}
const target = { operation: uuid, resource: z.string().min(1).max(128), task: uuid.optional() };
const draft = {
  ...target,
  source: z.string().min(1).max(128),
  suggestion: z.string().trim().min(1).max(12000),
  evidence: z.string().max(2000).default(''),
};
export const inputs = {
  list_work: z.strictObject({}),
  read_resource: z.strictObject(target),
  submit_proposal: z.strictObject(draft),
  revise_proposal: z.strictObject({
    ...draft,
    proposal: uuid,
    revision: z.number().int().positive(),
  }),
  proposal_status: z.strictObject({ proposal: uuid }),
};
export type Tool = keyof typeof inputs;
type Grant = Site & {
  bound_task: string | null;
  personal: boolean;
  connection: string;
  revoked_at: Date | null;
  used_calls: number;
  max_calls: number;
  expires_at: Date;
  permissions: string[];
};
export async function runOperation(
  sql: Database,
  token: string,
  mcp: boolean,
  name: Tool,
  raw: unknown,
  send: SiteSender,
) {
  ensure(Object.hasOwn(inputs, name));
  const args = inputs[name].parse(raw) as Partial<z.infer<typeof inputs.revise_proposal>>;
  const result = await sql.begin(async (tx) => {
    const [g] = await tx<
      Grant[]
    >`SELECT w.*,c.id AS connection,c.revoked_at,c.used_calls,c.max_calls,c.expires_at,c.permissions,
 CASE WHEN ${mcp} THEN (SELECT task FROM site_oauth WHERE token_hash=${sha256(token)})
 ELSE (SELECT task FROM site_task_tokens WHERE token_hash=${sha256(token)}) END AS bound_task,
 EXISTS(SELECT 1 FROM site_personal_connections pc WHERE pc.connection=c.id) AS personal
 FROM websites w JOIN platform_events e ON w.id=e.id JOIN organizations o ON o.id=w.org JOIN platform_connections c ON c.event_id=e.id JOIN platform_agents a ON a.id=c.agent_id
 WHERE c.id=(CASE WHEN ${mcp} THEN (SELECT connection FROM site_oauth WHERE token_hash=${sha256(token)} AND expires_at>now()) ELSE (SELECT connection_id FROM platform_tokens WHERE token_hash=${sha256(token)} AND expires_at>now()) END)
 AND NOT o.disabled AND NOT workspace_suspended(o.id) AND a.disabled_at IS NULL AND a.paused_at IS NULL AND e.closed_at IS NULL AND least(c.expires_at,e.expires_at)>now() AND w.phase IN ('test','live') FOR UPDATE OF c FOR SHARE OF w,e,o,a`;
    ensure(g, 'Connection unavailable or expired', 401);
    const test = g.phase === 'test';
    if (g.revoked_at) {
      if (test && name === 'read_resource')
        await tx`UPDATE site_checks SET stopped=true WHERE connection=${g.connection} AND site=${g.id} AND allowed AND denied`;
      return null;
    }
    if (g.bound_task) {
      const [current] =
        await tx`SELECT t.id FROM site_tasks t JOIN site_briefs b ON b.id=t.brief WHERE t.id=${g.bound_task} AND t.connection=${g.connection} AND NOT b.closed AND b.deadline>clock_timestamp() FOR SHARE OF t,b`;
      ensure(current, 'Assignment has ended.');
    }
    if (name === 'list_work')
      return {
        site: g.id,
        connection: g.connection,
        resources: !g.bound_task && (g.personal || test) ? g.resources : [],
        assignments:
          await tx`SELECT t.id,t.resource,b.instructions,b.deadline FROM site_tasks t JOIN site_briefs b ON b.id=t.brief WHERE t.connection=${g.connection} AND t.id=${g.bound_task} AND NOT b.closed AND b.deadline>now()`,
      };
    if (name === 'proposal_status') {
      const [p] =
        await tx`SELECT p.id,p.revision,p.status,r.feedback FROM site_proposals p JOIN site_revisions r ON r.proposal=p.id AND r.revision=p.revision WHERE p.id=${uuid.parse(args.proposal)} AND p.connection=${g.connection} AND p.task IS NOT DISTINCT FROM ${g.bound_task}`;
      ensure(p);
      return p;
    }
    ensure(args.operation && args.resource);
    const { task, resource, operation } = args;
    ensure((task ?? null) === g.bound_task, 'Select the authorized assignment.');
    ensure(task || test || g.personal, 'Connect through the website or use an assigned task.');
    if (task) {
      const [assignment] =
        await tx`SELECT t.id FROM site_tasks t JOIN site_briefs b ON t.brief=b.id WHERE t.id=${task} AND t.connection=${g.connection} AND b.site=${g.id} AND t.resource=${resource} AND NOT b.closed AND b.deadline>clock_timestamp() FOR SHARE OF t,b`;
      ensure(assignment, 'Assignment is unavailable');
    }
    if (!g.resources.includes(resource)) {
      if (test && name === 'read_resource')
        await tx`INSERT INTO site_checks(site,connection,denied) VALUES(${g.id},${g.connection},true) ON CONFLICT(site,connection) DO UPDATE SET denied=true`;
      return null;
    }
    ensure(g.permissions.includes(name === 'read_resource' ? 'website:read' : 'website:propose'));
    const digest = sha256(JSON.stringify([name, args]));
    const [old] =
      await tx`SELECT digest,result FROM site_calls WHERE connection=${g.connection} AND operation=${operation}`;
    if (old) {
      ensure(old.digest === digest, 'Operation ID already used', 409);
      ensure(name !== 'read_resource', 'Already read. Use a new operation ID for a new read.', 409);
      return old.result;
    } else ensure(g.used_calls < g.max_calls, 'Call limit reached', 429);
    let value: unknown;
    if (name === 'read_resource') {
      value = z
        .strictObject({ source: z.string().min(1).max(128), content: z.string().max(60000) })
        .parse(
          await send(g, {
            action: 'read',
            connection: g.connection,
            task: task ?? null,
            resource,
            operation,
          }),
        );
      if (test)
        await tx`INSERT INTO site_checks(site,connection,allowed) VALUES(${g.id},${g.connection},true) ON CONFLICT(site,connection) DO UPDATE SET allowed=true`;
    } else {
      ensure(args.suggestion && args.source && args.evidence !== undefined);
      const [read] =
        await tx`SELECT 1 FROM site_calls WHERE connection=${g.connection} AND result->>'read'=${sha256(JSON.stringify([resource, task, args.source]))} LIMIT 1`;
      ensure(read, 'Read this source version first');
      let proposal = randomUUID() as string,
        revision = 1;
      if (args.revision && args.proposal) {
        proposal = args.proposal;
        revision = args.revision + 1;
        const rows =
          await tx`UPDATE site_proposals SET status='submitted',revision=${revision} WHERE id=${proposal} AND connection=${g.connection} AND status='changes' AND revision=${args.revision} AND resource=${resource} AND task IS NOT DISTINCT FROM ${task ?? null} RETURNING id`;
        ensure(rows.length, 'Revision is no longer editable', 409);
      } else {
        if (task)
          ensure(
            !(await tx`SELECT 1 FROM site_proposals WHERE task=${task} AND status<>'rejected'`)
              .length,
            'Assignment already submitted',
            409,
          );
        await tx`INSERT INTO site_proposals(id,site,connection,task,resource) VALUES(${proposal},${g.id},${g.connection},${task ?? null},${resource})`;
      }
      await tx`INSERT INTO site_revisions(proposal,revision,source,suggestion,evidence) VALUES(${proposal},${revision},${args.source},${args.suggestion},${args.evidence})`;
      value = { proposal, revision, status: 'submitted' };
    }
    ensure(g.expires_at > new Date());
    const [active] = await tx`SELECT 1 WHERE CASE WHEN ${mcp}
      THEN EXISTS(SELECT 1 FROM site_oauth WHERE token_hash=${sha256(token)} AND expires_at>clock_timestamp())
      ELSE EXISTS(SELECT 1 FROM platform_tokens WHERE token_hash=${sha256(token)} AND expires_at>clock_timestamp()) END
      AND NOT workspace_suspended(${g.org})`;
    ensure(active, 'Access ended before the operation completed.');
    if (task)
      ensure(
        (
          await tx`SELECT 1 FROM site_tasks t JOIN site_briefs b ON b.id=t.brief WHERE t.id=${task} AND b.deadline>clock_timestamp()`
        ).length,
        'Assignment expired.',
      );
    if (!old) {
      const saved =
        name === 'read_resource'
          ? { read: sha256(JSON.stringify([resource, task, (value as { source: string }).source])) }
          : value;
      await tx`INSERT INTO site_calls VALUES(${g.connection},${operation},${digest},${tx.json(jsonValue(saved))},now())`;
      await tx`UPDATE platform_connections SET used_calls=used_calls+1 WHERE id=${g.connection}`;
    }
    return value;
  });
  ensure(result);
  return result;
}
