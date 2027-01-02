import { randomUUID, randomBytes, timingSafeEqual, generateKeyPairSync } from 'node:crypto';
import { draftOrganizationAudit, rehearseOrganizationAnchor } from '@leash/identity';
import type { FastifyInstance } from 'fastify';
import { eventInput } from '@leash/shared';
import { z } from 'zod';
import { type Database, sha256, jsonValue } from './database.js';
import type { DashboardAuth } from './workspace-policy.js';
import { ensure, uuid, inputs, runOperation } from './site-operations.js';
import { siteRequest, siteSignature, type Site } from './site-handler.js';
import { registerSiteMcp } from './site-mcp.js';
import { ApiError } from './errors.js';
const resource = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_.:-]{1,128}$/);
const resources = z
  .array(resource)
  .min(1)
  .max(100)
  .refine((r) => new Set(r).size === r.length);
const setup = z.object({
  consent: z.literal(true),
  origin: z
    .string()
    .url()
    .max(240)
    .refine((v) => new URL(v).origin === v && v.startsWith('https://') && !new URL(v).port),
  name: z.string().trim().min(2).max(80),
  resources,
  days: z.number().int().min(1).max(365),
  calls: z.number().int().min(5).max(10000),
  parent: uuid.optional(),
});
const brief = z.object({
  title: z.string().trim().min(3).max(120),
  instructions: z.string().trim().min(5).max(4000),
  distribution: z.enum(['public', 'application', 'invite']),
  mode: z.enum(['exclusive', 'collaborative']),
  resources,
  deadline: z.string().datetime(),
  consent: z.literal(true),
});
const cmd = z.object({ op: z.string(), id: uuid.optional(), site: uuid.optional() }).passthrough();
const base = '/v1/platform/websites';
export function registerWebsites(
  app: FastifyInstance,
  sql: Database,
  origin: string,
  owner: (header?: string) => Promise<string>,
  organization: DashboardAuth,
  websiteKey: (id: string) => string,
  transport = siteRequest,
) {
  const send = (site: Site, payload: Record<string, unknown>) =>
    transport({ ...site, signing_key: websiteKey(site.id) }, payload);
  registerSiteMcp(app, sql, origin, owner, send);
  app.post('/v1/sites/tools/:tool', async (req) => {
    ensure(req.headers.authorization, 'Agent token required', 401);
    const tool = z
      .enum(Object.keys(inputs) as [keyof typeof inputs, ...(keyof typeof inputs)[]])
      .parse((req.params as { tool: string }).tool);
    const token = z
      .string()
      .regex(/^Bearer [\w-]{43}$/)
      .parse(req.headers.authorization)
      .slice(7);
    return runOperation(sql, token, false, tool, req.body, send);
  });
  app.post(base + '/manage', async (req) => {
    const header = req.headers.authorization;
    const org = await organization(header, 'members.manage');
    const [admin] =
      await sql`SELECT p.owner FROM platform_sessions s JOIN platform_sessions p ON p.id=s.parent_session_id WHERE s.token_hash=${sha256(header!.slice(7))} AND p.expires_at>now() AND s.expires_at>now()`;
    ensure(admin, 'Sign in as a workspace owner or administrator.');
    const input = cmd.parse(req.body);
    if (input.op === 'save-draft') {
      const draft = setup.omit({ consent: true }).parse(input);
      await sql`INSERT INTO website_setup_drafts(org,owner_id,settings) SELECT ${org},id,${sql.json(jsonValue(draft))} FROM platform_accounts WHERE subject=${admin.owner}
       ON CONFLICT(org,owner_id) DO UPDATE SET settings=excluded.settings,updated_at=now()`;
      return { ok: true };
    }
    if (input.op === 'rehearse') {
      ensure(input.confirm === true);
      // Deliberately use no workspace, account or job data in this synthetic-only pilot.
      const organization = randomUUID(),
        representative = randomUUID(),
        participant = randomUUID();
      const keys = generateKeyPairSync('ed25519');
      const batch = draftOrganizationAudit(
        {
          version: 'onleash/organization-audit/synthetic/v1',
          chain: 11155111,
          batch: randomUUID(),
          organization,
          representative,
          events: ['permission_changed', 'access_revoked'].map((_, i) => ({
            id: randomUUID(),
            organization,
            affected: [participant],
            at: new Date().toISOString(),
            control: i ? 'access_revoked' : 'permission_changed',
          })),
        },
        keys.privateKey,
      );
      const approvals = new Set<string>([representative, participant]);
      const preview = rehearseOrganizationAnchor(
        batch,
        keys.publicKey,
        (subject, root) => approvals.has(subject) && root === batch.root,
        batch.root,
      );
      return { preview };
    }
    if (input.op === 'list')
      return {
        draft: (
          await sql`SELECT settings FROM website_setup_drafts d JOIN platform_accounts a ON a.id=d.owner_id WHERE d.org=${org} AND a.subject=${admin.owner}`
        )[0]?.settings,
        sites:
          await sql`SELECT w.id,w.origin,w.phase,w.resources,w.verified_at,w.parent,e.input->>'name' AS name,e.expires_at,e.closed_at,
 (SELECT json_build_object('allowed',k.allowed,'denied',k.denied,'applied',EXISTS(SELECT 1 FROM site_proposals p WHERE p.connection=k.connection AND p.status='applied'),'stopped',k.stopped)
 FROM site_checks k WHERE k.site=w.id ORDER BY k.stopped DESC,k.allowed DESC,k.denied DESC LIMIT 1) AS checks,
 EXISTS(SELECT 1 FROM site_checks k JOIN site_proposals p ON p.connection=k.connection WHERE k.site=w.id AND k.allowed AND k.denied AND k.stopped AND p.status='applied') AS passed
 FROM websites w JOIN platform_events e ON e.id=w.id WHERE w.org=${org} ORDER BY w.created_at DESC`,
        briefs: await sql`SELECT b.*,t.id AS task,t.resource,t.connection,
          (SELECT p.status FROM site_proposals p WHERE p.task=t.id AND p.connection=t.connection ORDER BY p.created_at DESC LIMIT 1) AS progress
          FROM site_briefs b JOIN websites w ON w.id=b.site JOIN site_tasks t ON t.brief=b.id WHERE w.org=${org} ORDER BY b.published_at DESC`,
        applications:
          await sql`SELECT a.* FROM site_participants a JOIN site_briefs b ON a.brief=b.id JOIN websites w ON w.id=b.site WHERE w.org=${org} AND NOT a.approved`,
        proposals:
          await sql`SELECT p.*,r.source,r.suggestion,r.evidence,w.origin FROM site_proposals p JOIN websites w ON w.id=p.site JOIN site_revisions r ON p.id=r.proposal AND p.revision=r.revision WHERE w.org=${org} AND p.task IS NOT NULL ORDER BY p.created_at DESC LIMIT 100`,
      };
    if (input.op === 'create') {
      const v = setup.parse(input);
      const id = randomUUID(),
        key = websiteKey(id);
      const expires = new Date(Date.now() + v.days * 86400000);
      const rules = eventInput.parse({
        name: v.name,
        kind: 'task',
        description:
          'Read assigned resources and propose changes. A person must apply edits on ' +
          v.origin +
          '.',
        resource: 'website:' + id,
        roles: [
          {
            name: 'Contributor',
            permissions: ['website:read', 'website:propose'],
            max_calls: v.calls,
          },
        ],
        redirect_uri: v.origin + '/connect/callback',
        expires_at: expires.toISOString(),
      });
      await sql.begin(async (tx) => {
        if (v.parent) {
          const [passed] =
            await tx`SELECT 1 FROM websites w JOIN site_checks k ON k.site=w.id JOIN site_proposals p ON p.connection=k.connection WHERE w.org=${org} AND w.id=${v.parent} AND w.phase='test' AND k.allowed AND k.denied AND k.stopped AND p.status='applied' AND w.resources=${tx.json(v.resources)}`;
          ensure(passed, 'Finish the test before creating a live site.');
        }
        await tx`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES(${id},${org},${tx.json(jsonValue(rules))},${expires})`;
        await tx`INSERT INTO websites(id,org,origin,resources,phase,parent) VALUES(${id},${org},${v.origin},${tx.json(v.resources)},'draft',${v.parent ?? null})`;
        await tx`DELETE FROM website_setup_drafts WHERE org=${org} AND owner_id=(SELECT id FROM platform_accounts WHERE subject=${admin.owner})`;
      });
      return { id, key };
    }
    if (input.op === 'review') return review(input, admin.owner, org);
    const site = uuid.parse(input.site);
    const [w] = await sql<
      (Site & { parent: string | null })[]
    >`SELECT * FROM websites WHERE id=${site} AND org=${org}`;
    ensure(w);
    if (input.op === 'verify') {
      ensure(w.phase === 'draft');
      const nonce = randomUUID();
      const reply = z
        .object({ proof: z.string(), resources })
        .parse(await send(w, { action: 'verify', challenge: nonce }));
      ensure(
        reply.proof === siteSignature(websiteKey(site), nonce) &&
          w.resources.every((r) => reply.resources.includes(r)),
        'Check the site secret and supported resources.',
      );
      await sql`UPDATE websites SET verified_at=now(),phase=CASE WHEN parent IS NULL THEN 'test' ELSE 'draft' END WHERE id=${site} AND phase='draft'`;
    } else if (input.op === 'launch') {
      ensure(
        w.parent &&
          w.verified_at &&
          Date.now() - w.verified_at.getTime() < 3600000 &&
          input.confirm === true,
      );
      const rows = await sql`UPDATE websites w SET phase='live' FROM platform_events e
          WHERE w.id=${site} AND w.phase='draft' AND w.id=e.id AND e.expires_at>now() AND e.closed_at IS NULL
          AND NOT workspace_suspended(w.org) AND w.verified_at>now()-interval '1 hour'
          AND EXISTS (SELECT 1 FROM websites t JOIN site_checks k ON k.site=t.id
           JOIN site_proposals p ON p.connection=k.connection AND p.site=t.id
           WHERE t.id=w.parent AND t.org=w.org AND t.resources=w.resources AND t.phase='test'
           AND k.allowed AND k.denied AND k.stopped AND p.status='applied') RETURNING w.id`;
      ensure(rows.length);
    } else if (input.op === 'pause') {
      await sql`UPDATE websites SET phase='paused' WHERE id=${site}`;
    } else if (input.op === 'publish') {
      const b = brief.parse(input);
      ensure(
        w.phase === 'live' &&
          b.resources.every((r) => w.resources.includes(r)) &&
          (b.mode === 'exclusive' ? b.resources.length === 1 : b.resources.length > 1),
        'Select one resource for exclusive work or several for collaborative work.',
      );
      const id = randomUUID();
      await sql.begin(async (tx) => {
        const [e] =
          await tx`SELECT 1 FROM platform_events e JOIN websites w ON w.id=e.id WHERE e.id=${site} AND w.phase='live' AND NOT workspace_suspended(w.org) AND e.closed_at IS NULL AND ${b.deadline}::timestamptz BETWEEN clock_timestamp() AND e.expires_at FOR SHARE`;
        ensure(e, 'Choose a deadline before access expires.');
        await tx`INSERT INTO site_briefs(id,site,title,instructions,distribution,mode,deadline) VALUES(${id},${site},${b.title},${b.instructions},${b.distribution},${b.mode},${b.deadline})`;
        for (const r of b.resources)
          await tx`INSERT INTO site_tasks(id,brief,resource) VALUES(${randomUUID()},${id},${r})`;
      });
      return { id };
    } else if (input.op === 'approve') {
      const id = uuid.parse(input.id),
        account = uuid.parse(input.account);
      const [b] =
        await sql`SELECT distribution FROM site_briefs WHERE id=${id} AND site=${site} AND NOT closed`;
      ensure(b);
      if (b.distribution === 'invite')
        await sql`INSERT INTO site_participants VALUES(${id},${account},true) ON CONFLICT DO NOTHING`;
      else
        await sql`UPDATE site_participants SET approved=true WHERE brief=${id} AND account=${account}`;
    } else if (input.op === 'release') {
      await sql.begin(async (tx) => {
        const [t] =
          await tx`SELECT t.id FROM site_tasks t JOIN site_briefs b ON b.id=t.brief WHERE t.id=${uuid.parse(input.id)} AND b.site=${site} AND NOT b.closed FOR UPDATE OF t`;
        ensure(t);
        await tx`SELECT id FROM site_proposals WHERE task=${t.id} FOR UPDATE`;
        ensure(
          !(
            await tx`SELECT 1 FROM site_proposals WHERE task=${t.id} AND status IN ('accepted','applied')`
          ).length,
        );
        await tx`UPDATE site_proposals SET status='rejected' WHERE task=${t.id} AND status IN ('submitted','changes')`;
        await tx`UPDATE site_tasks SET connection=null,claimed_at=null WHERE id=${t.id}`;
        await tx`DELETE FROM site_oauth WHERE task=${t.id}`;
        await tx`DELETE FROM platform_tokens WHERE token_hash IN (SELECT token_hash FROM site_task_tokens WHERE task=${t.id})`;
      });
    } else if (input.op === 'close')
      await sql`UPDATE site_briefs SET closed=true WHERE id=${uuid.parse(input.id)} AND site=${site}`;
    else ensure(false);
    return { ok: true };
  });

  app.post(base + '/mine', async (req) => {
    const who = await owner(req.headers.authorization),
      input = cmd.parse(req.body);
    const [a] = await sql`SELECT id FROM platform_accounts WHERE subject=${who}`;
    ensure(a);
    if (input.op === 'list')
      return {
        account: a.id,
        grants:
          await sql`SELECT c.id,c.event_id AS site,w.origin,w.phase,c.resource,c.expires_at,c.max_calls,c.used_calls,a.name,
 CASE WHEN w.phase='test' OR EXISTS(SELECT 1 FROM site_personal_connections pc WHERE pc.connection=c.id) THEN w.resources END AS personal,
          EXISTS(SELECT 1 FROM site_proposals p WHERE p.connection=c.id AND p.status='applied') AS applied
          FROM platform_connections c JOIN websites w ON w.id=c.event_id JOIN platform_agents a ON a.id=c.agent_id WHERE a.owner=${who} AND c.revoked_at IS NULL AND c.expires_at>now() AND w.phase IN ('test','live')`,
        jobs: await sql`SELECT b.id,b.site,b.title,b.distribution,b.mode,b.deadline,t.id AS task,t.connection IS NULL AS available,pa.approved,
 (row_number() OVER (PARTITION BY b.id ORDER BY t.id))::int AS slot,
 CASE WHEN a.owner=${who} THEN t.connection END AS connection,
 CASE WHEN a.owner=${who} THEN t.resource END AS assigned FROM site_briefs b JOIN websites w ON w.id=b.site JOIN site_tasks t ON t.brief=b.id LEFT JOIN platform_connections c ON c.id=t.connection LEFT JOIN platform_agents a ON a.id=c.agent_id LEFT JOIN site_participants pa ON pa.brief=b.id AND pa.account=${a.id}
 JOIN platform_events e ON e.id=w.id JOIN organizations o ON o.id=w.org
 WHERE NOT b.closed AND b.deadline>now() AND w.phase='live' AND e.closed_at IS NULL AND NOT o.disabled AND NOT workspace_suspended(w.org) AND (b.distribution<>'invite' OR pa.approved) ORDER BY b.published_at DESC,b.id,t.id LIMIT 200`,
        proposals:
          await sql`SELECT p.*,r.source,r.suggestion,r.evidence,r.feedback,w.origin FROM site_proposals p JOIN websites w ON w.id=p.site JOIN site_revisions r ON p.id=r.proposal AND p.revision=r.revision JOIN platform_connections c ON p.connection=c.id JOIN platform_agents a ON a.id=c.agent_id WHERE a.owner=${who} ORDER BY p.created_at DESC LIMIT 100`,
      };
    if (input.op === 'review') return review(input, who, null);
    const id = uuid.parse(input.id);
    if (input.op === 'task-token') {
      const token = randomBytes(32).toString('base64url');
      return sql.begin(async (tx) => {
        const [grant] = await tx`INSERT INTO platform_tokens(token_hash,connection_id,expires_at)
          SELECT ${sha256(token)},c.id,least(c.expires_at,b.deadline,now()+interval '1 hour')
          FROM site_tasks t JOIN site_briefs b ON t.brief=b.id JOIN websites w ON b.site=w.id
          JOIN platform_connections c ON t.connection=c.id AND w.id=c.event_id JOIN platform_agents a ON a.id=c.agent_id
          JOIN platform_events e ON e.id=w.id JOIN organizations o ON o.id=w.org
          WHERE t.id=${id} AND a.owner=${who} AND c.revoked_at IS NULL AND c.expires_at>now()
          AND a.disabled_at IS NULL AND a.paused_at IS NULL AND NOT o.disabled AND NOT workspace_suspended(o.id)
          AND e.closed_at IS NULL AND NOT b.closed AND b.deadline>now() AND w.phase='live'
          FOR SHARE OF t,c,a,e,w,b,o RETURNING expires_at`;
        ensure(grant);
        await tx`INSERT INTO site_task_tokens VALUES(${sha256(token)},${id})`;
        return { token, expires: grant.expires_at };
      });
    }
    if (input.op === 'trial' || input.op === 'revoke-test') {
      const token = randomBytes(32).toString('base64url');
      const [grant] = await sql`INSERT INTO platform_tokens(token_hash,connection_id,expires_at)
       SELECT ${sha256(token)},c.id,least(c.expires_at,now()+interval '1 minute')
       FROM platform_connections c JOIN platform_agents a ON a.id=c.agent_id JOIN websites w ON w.id=c.event_id
       WHERE c.id=${id} AND a.owner=${who} AND c.revoked_at IS NULL AND c.expires_at>now() AND w.phase='test'
       RETURNING connection_id`;
      ensure(grant);
      try {
        const [w] =
          await sql`SELECT w.resources->>0 AS resource FROM websites w JOIN platform_connections c ON c.event_id=w.id WHERE c.id=${id} AND w.phase='test'`;
        ensure(w);
        const read = (resource: string) =>
          runOperation(
            sql,
            token,
            false,
            'read_resource',
            { resource, operation: randomUUID() },
            send,
          );
        const expectDenied = async (resource: string) => {
          try {
            await read(resource);
          } catch (error) {
            if (error instanceof ApiError && error.statusCode === 403) return;
            throw error;
          }
          throw new ApiError(409, 'check_failed', 'The protected read unexpectedly succeeded.');
        };
        if (input.op === 'revoke-test') {
          const stopped =
            await sql`UPDATE platform_connections SET revoked_at=now() WHERE id=${id} AND EXISTS(SELECT 1 FROM site_checks k JOIN site_proposals p ON k.connection=p.connection WHERE k.connection=${id} AND k.allowed AND k.denied AND p.status='applied') RETURNING id`;
          ensure(stopped.length, 'Complete the test and confirm application first.');
          await expectDenied(w.resource);
        } else {
          const { source } = z.object({ source: z.string() }).parse(await read(w.resource));
          await expectDenied('outside-' + randomUUID());
          await runOperation(
            sql,
            token,
            false,
            'submit_proposal',
            {
              resource: w.resource,
              operation: randomUUID(),
              source,
              suggestion: 'Synthetic test change. Review this guide before publishing.',
              evidence: 'Onleash installation check',
            },
            send,
          );
        }
        return { ok: true };
      } finally {
        await sql`DELETE FROM platform_tokens WHERE token_hash=${sha256(token)}`;
      }
    }
    if (input.op === 'apply') {
      await sql`INSERT INTO site_participants SELECT id,${a.id},false FROM site_briefs WHERE id=${id} AND distribution='application' AND NOT closed AND deadline>now() ON CONFLICT DO NOTHING`;
    } else if (input.op === 'claim') {
      const connection = uuid.parse(input.connection);
      const rows =
        await sql`UPDATE site_tasks t SET connection=c.id,claimed_at=now() FROM site_briefs b JOIN websites w ON b.site=w.id JOIN platform_connections c ON c.event_id=w.id JOIN platform_agents a ON a.id=c.agent_id JOIN platform_events e ON e.id=w.id JOIN organizations o ON w.org=o.id WHERE t.id=${id} AND t.connection IS NULL AND t.brief=b.id AND NOT b.closed AND b.deadline>now() AND c.id=${connection} AND a.owner=${who} AND a.disabled_at IS NULL AND a.paused_at IS NULL AND c.revoked_at IS NULL AND c.expires_at>now() AND e.closed_at IS NULL AND NOT o.disabled AND NOT workspace_suspended(w.org) AND w.phase='live' AND (b.distribution='public' OR EXISTS(SELECT 1 FROM site_participants p WHERE p.brief=b.id AND p.account=${a.id} AND p.approved)) RETURNING t.id`;
      ensure(rows.length, 'Assignment unavailable. Refresh to see current openings.', 409);
    } else ensure(false);
    return { ok: true };
  });
  async function review(input: unknown, who: string, org: string | null) {
    const v = z
      .object({
        id: uuid,
        revision: z.number().int(),
        decision: z.enum(['accepted', 'changes', 'rejected']),
        feedback: z.string().max(2000),
      })
      .parse(input);
    return sql.begin(async (tx) => {
      const [p] =
        await tx`SELECT p.*,a.owner,w.org FROM site_proposals p JOIN websites w ON p.site=w.id JOIN platform_connections c ON c.id=p.connection JOIN platform_agents a ON a.id=c.agent_id WHERE p.id=${v.id} AND p.status='submitted' AND p.revision=${v.revision} FOR UPDATE OF p`;
      ensure(p, 'This revision has already been reviewed.', 409);
      ensure(org ? p.org === org && p.task && p.owner !== who : !p.task && p.owner === who);
      await tx`UPDATE site_revisions SET decision=${v.decision},feedback=${v.feedback},reviewer=${who} WHERE proposal=${v.id} AND revision=${v.revision}`;
      await tx`UPDATE site_proposals SET status=${v.decision} WHERE id=${v.id}`;
      return { ok: true };
    });
  }
  app.post('/v1/sites/native', async (req) => {
    ensure(req.headers['onleash-signature'], 'Signed website request required', 401);
    const body = z
      .object({
        site: uuid,
        proposal: uuid,
        time: z.number(),
        action: z.enum(['lookup', 'applied']),
        revision: z.number().int(),
        nativeId: z.string().min(1).max(128).optional(),
      })
      .strict()
      .parse(req.body);
    const sig = z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .parse(req.headers['onleash-signature']);
    return sql.begin(async (tx) => {
      const [p] =
        await tx`SELECT p.*,r.source,r.suggestion FROM site_proposals p JOIN websites w ON w.id=p.site JOIN organizations o ON o.id=w.org JOIN site_revisions r ON p.id=r.proposal AND p.revision=r.revision WHERE p.site=${body.site} AND p.id=${body.proposal} AND p.revision=${body.revision} AND p.status IN ('accepted','applied') AND w.phase IN ('test','live') AND NOT o.disabled AND NOT workspace_suspended(w.org) FOR UPDATE OF p`;
      ensure(
        p &&
          Math.abs(Date.now() - body.time) < 60000 &&
          timingSafeEqual(
            Buffer.from(sig),
            Buffer.from(siteSignature(websiteKey(body.site), JSON.stringify(req.body))),
          ),
      );
      if (body.action === 'lookup')
        return {
          source: p.source,
          suggestion: p.suggestion,
          resource: p.resource,
          connection: p.connection,
          task: p.task,
          status: p.status,
        };
      ensure(body.nativeId);
      const [existing] = await tx`SELECT native_id FROM site_receipts WHERE proposal=${p.id}`;
      if (existing) ensure(existing.native_id === body.nativeId, 'Conflicting receipt', 409);
      else {
        await tx`INSERT INTO site_receipts(proposal,revision,native_id) VALUES(${p.id},${p.revision},${body.nativeId})`;
        await tx`UPDATE site_proposals SET status='applied' WHERE id=${p.id}`;
      }
      return { ok: true };
    });
  });
}
