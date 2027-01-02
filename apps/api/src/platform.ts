import { addressSchema } from '@leash/shared';
import { limitAuthSource } from './auth-limits.js';
import { admit } from './capacity.js';
import { plan, reserveAgentSeat } from './plan.js';
import { activeGithubBinding } from './github-binding.js';
import type { DashboardAuth } from './workspace-policy.js';
import { pageOrder, pageOf } from './paging.js';
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { verifyMessage } from 'viem';
import { z } from 'zod';
import {
  eventInput,
  permissionSchema,
  platformAgentInput,
  type PlatformEventInput,
  type PlatformAgentInput,
} from '@leash/shared';
import { ApiError } from './errors.js';
import { jsonValue, rateLimit, sha256, type Database } from './database.js';
import { registerRotation } from './services/agents/rotation.js';
import { agentAssurance } from './services/agents/index.js';
import { registerPlatformWorkflows, type WorkflowOptions } from './platform-workflows.js';
import { registerWebsites } from './websites.js';

const uuid = z.string().uuid();
const secret = () => randomBytes(32).toString('base64url');
const missing = () => new ApiError(404, 'not_found', 'Not found or no longer available');
const denied = (message: string) => new ApiError(403, 'denied', message);
const invalid = (message: string) => new ApiError(409, 'conflict', message);
import {
  authenticateIdentity,
  bearer,
  freshAccount,
  registerAccounts,
  type GithubLogin,
} from './accounts.js';
type EventRow = {
  id: string;
  organization_id: string;
  organization_name: string;
  input: PlatformEventInput;
  expires_at: Date;
  closed_at: Date | null;
};
type AgentRow = PlatformAgentInput & {
  id: string;
  owner: string;
  disabled_at: Date | null;
  paused_at: Date | null;
};
type SessionRow = {
  id: string;
  event_id: string;
  role: string;
  redirect_uri: string;
  state: string;
  code_challenge: string;
  expires_at: Date;
  consumed_at: Date | null;
};
type ConnectionRow = {
  id: string;
  agent_id: string;
  event_id: string;
  owner: string;
  organization_id: string;
  role: string;
  permissions: string[];
  resource: string;
  max_calls: number;
  used_calls: number;
  expires_at: Date;
  revoked_at: Date | null;
  disabled_at: Date | null;
  closed_at: Date | null;
  organization_disabled: boolean;
};
const isActive = (c: ConnectionRow) =>
  !c.revoked_at &&
  !c.disabled_at &&
  !c.closed_at &&
  !c.organization_disabled &&
  c.expires_at > new Date();

/** Platform authorization boundary; separate workflow routes queue scoped read-only jobs. */
export function registerPlatform(
  app: FastifyInstance,
  sql: Database,
  origin: string,
  authenticateOrg: (header?: string) => Promise<string>,
  decisions: {
    /** Organization key or one-hour organization session, charged to the organization bucket. */
    authenticateDashboard: DashboardAuth;
    websiteKey: (id: string) => string;
    /** Checks the organization key without charging the organization's management bucket. */
    verifyOrganization: (header?: string) => Promise<string>;
    authorizeRateLimit: number;
    githubLogin?: GithubLogin | undefined;
    workflows?: WorkflowOptions | undefined;
  },
) {
  const prefix = '/v1/platform';
  const limits = { owner: 60, export: 60, notifications: 12, roster: 30 };
  const owner = async (header?: string, bucket: keyof typeof limits = 'owner') => {
    const [session] = await sql<
      { owner: string }[]
    >`SELECT owner FROM platform_sessions WHERE token_hash=${sha256(bearer(header))} AND role='owner' AND expires_at>now()`;
    if (!session) throw new ApiError(401, 'unauthorized', 'Your owner session has expired');
    await rateLimit(sql, `${bucket}:${session.owner}`, limits[bucket]);
    return session.owner;
  };
  registerRotation(app, sql, owner, origin);
  registerAccounts(app, sql, origin, owner, decisions.githubLogin);
  const organization = decisions.authenticateDashboard;
  registerWebsites(app, sql, origin, owner, organization, decisions.websiteKey);
  registerPlatformWorkflows(
    app,
    sql,
    { owner, organization, integration: authenticateOrg },
    { ...decisions.workflows, githubLogin: Boolean(decisions.githubLogin) },
  );
  const event = async (id: string, org?: string) => {
    uuid.parse(id);
    const [row] = await sql<
      EventRow[]
    >`SELECT e.*, o.name AS organization_name FROM platform_events e JOIN organizations o ON o.id=e.organization_id WHERE e.id=${id} AND NOT o.disabled`;
    if (!row || (org && org !== row.organization_id)) throw missing();
    return row;
  };
  const eventView = (e: EventRow) => ({
    ...e.input,
    id: e.id,
    organization_id: e.organization_id,
    organization_name: e.organization_name,
    closed_at: e.closed_at,
  });
  const connections = async (subject: string, organization: boolean, query: unknown) => {
    const rows =
      await sql`WITH visible AS NOT MATERIALIZED (SELECT c.*, CASE WHEN c.resource LIKE 'github:%' THEN EXISTS (
        SELECT FROM platform_github_bindings b WHERE ${activeGithubBinding(sql)}
      ) END AS github_bound, a.owner, a.name AS agent_name, a.endpoint AS agent_endpoint, a.public_key AS agent_public_key, COALESCE(a.disabled_at,a.paused_at) AS disabled_at, e.closed_at,
      e.organization_id, e.input->>'name' AS event_name, o.name AS organization_name, (o.disabled OR workspace_suspended(o.id)) AS organization_disabled
      FROM platform_connections c JOIN platform_agents a ON a.id=c.agent_id
      JOIN platform_events e ON e.id=c.event_id JOIN organizations o ON o.id=e.organization_id
      WHERE ${organization ? sql`e.organization_id=${subject}` : sql`a.owner=${subject}`}
      ) ${pageOrder(sql, query)}`;
    const page = pageOf(rows);
    return {
      ...page,
      items: page.items.map((row) => {
        const view = { ...row };
        for (const key of [
          'owner',
          'disabled_at',
          'closed_at',
          'organization_disabled',
          'github_binding_id',
        ])
          delete view[key];
        return {
          ...view,
          active: isActive(row as ConnectionRow) && row.used_calls < row.max_calls,
        };
      }),
    };
  };
  app.post(prefix + '/auth/challenge', async (request) => {
    const { address, link } = z
      .object({ link: z.boolean().optional(), address: addressSchema })
      .strict()
      .parse(request.body);
    const subject = address.toLowerCase(),
      id = randomUUID(),
      expires = new Date(Date.now() + 300000);
    await limitAuthSource(sql, request.rateSource, 'start');
    await rateLimit(sql, 'login:' + sha256(request.rateSource + ':' + subject), 10);
    const hash = link ? sha256(bearer(request.headers.authorization)) : null;
    const account = hash ? await sql.begin((tx) => freshAccount(tx, hash)) : null;
    const message = account
      ? `Leash link wallet v1\nAudience: ${origin}\nWallet: ${subject}\nAccount: ${account.id}\nNonce: ${id}\nExpires: ${expires.toISOString()}\nAllow this wallet to sign in to this account. This does not authorize wallet transactions.`
      : `Leash owner sign-in v1\nAudience: ${origin}\nOwner: ${subject}\nNonce: ${id}\nExpires: ${expires.toISOString()}\nSign in to manage your agents and organization connections. This does not authorize wallet transactions.`;
    await sql`INSERT INTO platform_challenges(id,subject,purpose,message,data,expires_at) VALUES (${id},${subject},${link ? 'wallet_link' : 'login'},${message},${sql.json({ hash })},${expires})`;
    return { challenge_id: id, message, expires_at: expires };
  });
  app.post(prefix + '/auth/verify', async (request) => {
    await limitAuthSource(sql, request.rateSource, 'finish');
    const data = z
      .object({ challenge_id: uuid, signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/) })
      .strict()
      .parse(request.body);
    return sql.begin(async (tx) => {
      const [c] = await tx<
        { subject: string; message: string; purpose: string; data: { hash: string | null } }[]
      >`SELECT * FROM platform_challenges WHERE id=${data.challenge_id} AND purpose IN ('login','wallet_link') AND consumed_at IS NULL AND expires_at>now() FOR UPDATE`;
      if (
        !c ||
        (c.purpose === 'wallet_link' &&
          c.data.hash !== sha256(bearer(request.headers.authorization)))
      )
        throw denied('Challenge expired or already used');

      if (
        !(await verifyMessage({
          address: c.subject as `0x${string}`,
          message: c.message,
          signature: data.signature as `0x${string}`,
        }))
      )
        throw denied('Signature does not match this owner');
      await tx`UPDATE platform_challenges SET consumed_at=now() WHERE id=${data.challenge_id}`;
      return authenticateIdentity(
        tx,
        'wallet',
        c.subject,
        data.challenge_id,
        c.data.hash ?? undefined,
        request.headers['user-agent'],
      );
    });
  });
  app.post(prefix + '/auth/logout', async (request) => {
    await sql`DELETE FROM platform_sessions WHERE token_hash=${sha256(bearer(request.headers.authorization))} AND role='owner'`;
    return { ok: true };
  });
  app.post(prefix + '/organization/session', async (request) => {
    const org = await authenticateOrg(request.headers.authorization);
    const token = secret(),
      expires = new Date(Date.now() + 3600000);
    // Recheck under lock so a concurrent key change cannot miss a new session.
    const [session] =
      await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at,integration_session)
      SELECT ${sha256(token)},${'org:' + org},${expires},true FROM organizations
      WHERE id=${org} AND NOT disabled AND api_key_hash=${sha256(request.headers.authorization!.slice(7))} FOR SHARE
      RETURNING id`;
    if (!session) throw denied('The integration key has changed.');
    return { token, organization_id: org, expires_at: expires };
  });
  app.post(prefix + '/organization/logout', async (request) => {
    await sql`DELETE FROM platform_sessions WHERE token_hash=${sha256(bearer(request.headers.authorization))} AND owner LIKE 'org:%'`;
    return { ok: true };
  });

  app.get(prefix + '/agents', async (request) => {
    const who = await owner(request.headers.authorization);
    return pageOf(
      await sql`WITH visible AS NOT MATERIALIZED (SELECT id,name,description,endpoint,public_key,managed,created_at,disabled_at,paused_at,
        ${agentAssurance(sql)} FROM platform_agents a WHERE owner=${who}) ${pageOrder(sql, request.query, 200)}`,
      200,
    );
  });
  app.post(prefix + '/agents/challenge', async (request) => {
    const who = await owner(request.headers.authorization);
    const input = platformAgentInput.parse(request.body);
    let canonical: string;
    try {
      if (!input.public_key.trim().startsWith('-----BEGIN PUBLIC KEY-----')) throw Error();
      const key = createPublicKey(input.public_key);
      if (key.asymmetricKeyType !== 'ed25519') throw Error();
      canonical = key.export({ format: 'pem', type: 'spki' }).toString();
    } catch {
      throw new ApiError(400, 'invalid_key', 'Use an Ed25519 public key in PEM format');
    }
    input.public_key = canonical;
    const id = randomUUID(),
      expires = new Date(Date.now() + 300000);
    const message = `Leash agent registration v1\nAudience: ${origin}\nOwner: ${who}\nMetadata SHA-256: ${sha256(JSON.stringify(input))}\nNonce: ${id}\nExpires: ${expires.toISOString()}`;
    await sql`INSERT INTO platform_challenges(id,subject,purpose,message,data,expires_at) VALUES (${id},${who},'agent',${message},${sql.json(input)},${expires})`;
    return { challenge_id: id, message, expires_at: expires };
  });
  app.post(prefix + '/agents', async (request, reply) => {
    const who = await owner(request.headers.authorization);
    const input = z
      .object({ challenge_id: uuid, signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/) })
      .strict()
      .parse(request.body);
    const result = await sql.begin(async (tx) => {
      await freshAccount(tx, sha256(bearer(request.headers.authorization)));
      const [c] = await tx<
        { message: string; data: PlatformAgentInput }[]
      >`SELECT * FROM platform_challenges WHERE id=${input.challenge_id} AND subject=${who} AND purpose='agent' AND consumed_at IS NULL AND expires_at>now() FOR UPDATE`;
      if (
        !c ||
        !verify(
          null,
          Buffer.from(c.message),
          c.data.public_key,
          Buffer.from(input.signature, 'base64url'),
        )
      )
        throw denied('Agent proof is invalid, expired or already used');
      admit('registration');
      const id = randomUUID(),
        a = c.data;
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${a.public_key},0))`;
      if (
        (await tx`SELECT 1 FROM platform_agent_keys WHERE fingerprint=${sha256(a.public_key)}`)
          .length
      )
        throw invalid('This agent key is already registered');
      const rows =
        await tx`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key) VALUES (${id},${who},${a.name},${a.description},${a.endpoint},${a.public_key}) ON CONFLICT(public_key) DO NOTHING RETURNING id`;
      if (!rows.length) throw invalid('This agent key is already registered');
      await tx`UPDATE platform_challenges SET consumed_at=now() WHERE id=${input.challenge_id}`;
      return { id, ...a };
    });
    return reply.code(201).send(result);
  });
  app.post<{ Params: { id: string } }>(prefix + '/agents/:id/disable', async (request) => {
    const who = await owner(request.headers.authorization),
      id = uuid.parse(request.params.id);
    const rows =
      await sql`UPDATE platform_agents SET disabled_at=COALESCE(disabled_at,now()) WHERE id=${id} AND owner=${who} RETURNING id`;
    if (!rows.length) throw missing();
    return { ok: true };
  });
  app.get(prefix + '/events', async (request) => {
    const org = await organization(request.headers.authorization, 'events.read');
    const rows = await sql<
      EventRow[]
    >`WITH visible AS NOT MATERIALIZED (SELECT e.*,o.name AS organization_name FROM platform_events e JOIN organizations o ON o.id=e.organization_id WHERE organization_id=${org} AND NOT EXISTS(SELECT 1 FROM websites w WHERE w.id=e.id)) ${pageOrder(sql, request.query)}`;
    const page = pageOf(rows);
    return { ...page, items: page.items.map(eventView) };
  });
  app.post(prefix + '/events', async (request, reply) => {
    const org = await organization(request.headers.authorization, 'events.manage'),
      input = eventInput.parse(request.body);
    const expires = new Date(input.expires_at);
    if (expires <= new Date() || expires.getTime() > Date.now() + 366 * 86400000)
      throw new ApiError(400, 'invalid_expiry', 'Expiry must be in the next year');
    const id = randomUUID();
    await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES (${id},${org},${sql.json(jsonValue(input))},${expires})`;
    return reply.code(201).send(eventView(await event(id, org)));
  });
  app.get<{ Params: { id: string } }>(prefix + '/events/:id', async (request) =>
    eventView(await event(request.params.id)),
  );
  app.post<{ Params: { id: string } }>(prefix + '/events/:id/close', async (request) => {
    const org = await organization(request.headers.authorization, 'events.manage'),
      e = await event(request.params.id, org);
    await sql`UPDATE platform_events SET closed_at=COALESCE(closed_at,now()) WHERE id=${e.id}`;
    return { ok: true };
  });
  app.post(prefix + '/connect-sessions', async (request, reply) => {
    const org = await authenticateOrg(request.headers.authorization);
    const input = z
      .object({
        event_id: uuid,
        role: z.string().max(120),
        redirect_uri: z.string().max(2048),
        state: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
        code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        code_challenge_method: z.literal('S256'),
      })
      .strict()
      .parse(request.body);
    const e = await event(input.event_id, org);
    if (
      e.closed_at ||
      e.expires_at <= new Date() ||
      !e.input.roles.some((r) => r.name === input.role) ||
      e.input.redirect_uri !== input.redirect_uri
    )
      throw denied('Event, role or registered callback is unavailable');
    const id = randomUUID(),
      expires = new Date(Date.now() + 600000);
    await sql`INSERT INTO platform_connect_sessions(id,event_id,role,redirect_uri,state,code_challenge,expires_at) VALUES (${id},${e.id},${input.role},${input.redirect_uri},${input.state},${input.code_challenge},${expires})`;
    return reply
      .code(201)
      .send({ id, connect_path: `/platform/connect?session=${id}`, expires_at: expires });
  });
  app.get<{ Params: { id: string } }>(prefix + '/connect-sessions/:id', async (request) => {
    const id = uuid.parse(request.params.id);
    const [s] = await sql<
      SessionRow[]
    >`SELECT * FROM platform_connect_sessions WHERE id=${id} AND expires_at>now() AND consumed_at IS NULL`;
    if (!s) throw missing();
    return {
      event: eventView(await event(s.event_id)),
      role: s.role,
      redirect_uri: s.redirect_uri,
    };
  });
  app.post(prefix + '/connections', async (request, reply) => {
    const who = await owner(request.headers.authorization);
    const input = z
      .object({
        agent_id: uuid,
        event_id: uuid,
        role: z.string().max(120),
        max_calls: z.number().int().positive(),
        session_id: uuid.optional(),
        consent: z.literal(true),
      })
      .strict()
      .parse(request.body);
    const result = await sql.begin(async (tx) => {
      // Serialize this pair without blocking independent agents or reversing authorization locks.
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${input.event_id + ':' + input.agent_id}, 0))`;
      const [e] = await tx<
        EventRow[]
      >`SELECT * FROM platform_events WHERE id=${input.event_id} FOR SHARE`;
      const [a] = await tx<
        AgentRow[]
      >`SELECT * FROM platform_agents WHERE id=${input.agent_id} AND owner=${who} FOR SHARE`;
      if (!e || !a) throw missing();
      if (
        (
          await tx`SELECT 1 FROM websites w WHERE w.id=${e.id} AND (w.phase NOT IN ('test','live')
          OR (w.phase='test' AND NOT EXISTS(SELECT 1 FROM platform_memberships m WHERE m.organization_id=w.org AND m.subject=${who} AND m.role IN ('owner','admin')))) FOR SHARE OF w`
        ).length
      )
        throw denied('This website is not active.');
      // A simultaneous removal must either see this grant or prevent its creation.
      await tx`SELECT pg_advisory_xact_lock_shared(hashtextextended(${'team:' + e.organization_id},0))`;
      if (
        (
          await tx`SELECT 1 FROM platform_removed_members WHERE organization_id=${e.organization_id} AND subject=${who}`
        ).length
      )
        throw denied('Rejoin this workspace before connecting an agent.');
      const [o] =
        await tx`SELECT id FROM organizations WHERE id=${e.organization_id} AND NOT disabled FOR SHARE`;
      const role = e.input.roles.find((r) => r.name === input.role);
      if (
        !o ||
        e.closed_at ||
        e.expires_at <= new Date() ||
        a.disabled_at ||
        a.paused_at ||
        !role ||
        input.max_calls > role.max_calls
      )
        throw denied('Agent, event, role or limit is unavailable');
      let session: SessionRow | undefined;
      if (input.session_id) {
        [session] = await tx<
          SessionRow[]
        >`SELECT * FROM platform_connect_sessions WHERE id=${input.session_id} AND event_id=${e.id} AND role=${input.role} AND expires_at>now() AND consumed_at IS NULL FOR UPDATE`;
        if (!session) throw denied('Connection session expired or already used');
      }
      const [existing] = await tx<
        ConnectionRow[]
      >`SELECT * FROM platform_connections WHERE event_id=${e.id} AND agent_id=${a.id} FOR UPDATE`;
      if (existing?.revoked_at)
        throw new ApiError(
          409,
          'connection_revoked',
          'Access was revoked for this agent. Ask the organizer for a new event to reconnect it.',
        );
      if (
        existing &&
        (!session ||
          existing.expires_at <= new Date() ||
          existing.role !== role.name ||
          input.max_calls > existing.max_calls)
      )
        throw invalid(
          'This agent already has a connection. Reconnection must keep its active role and cannot increase its limit. Manage it in your workspace.',
        );
      if (!existing) await reserveAgentSeat(tx, e.organization_id, a.id);
      const id = existing?.id ?? randomUUID();
      if (existing)
        await tx`UPDATE platform_connections SET max_calls=${input.max_calls} WHERE id=${id}`;
      else
        await tx`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at) VALUES (${id},${a.id},${e.id},${role.name},${tx.json(role.permissions)},${e.input.resource},${input.max_calls},${e.expires_at})`;
      if (
        plan.installations > 1 &&
        role.permissions.some((permission) =>
          ['github:repo', 'github:issue', 'github:comment'].includes(permission),
        )
      ) {
        const [bound] = await tx`SELECT b.id FROM platform_connections c
          JOIN platform_events e ON e.id=c.event_id
          JOIN platform_github_bindings b ON ${activeGithubBinding(tx)}
          WHERE c.id=${id} AND e.organization_id=${e.organization_id} FOR SHARE OF b`;
        if (!bound)
          throw denied('Connect the GitHub repository first, then use a new event invitation.');
      }
      if (!session) return { connection_id: id };
      const code = secret();
      await tx`UPDATE platform_connect_sessions SET consumed_at=now() WHERE id=${session.id}`;
      await tx`INSERT INTO platform_codes(code_hash,session_id,connection_id,expires_at) VALUES (${sha256(code)},${session.id},${id},${new Date(Date.now() + 60000)})`;
      const target = new URL(session.redirect_uri);
      target.searchParams.set('code', code);
      target.searchParams.set('state', session.state);
      target.searchParams.set('iss', origin);
      return { connection_id: id, redirect_to: target.href };
    });
    return reply.code(201).send(result);
  });
  app.post(prefix + '/exchange', async (request) => {
    const org = await authenticateOrg(request.headers.authorization);
    const input = z
      .object({
        code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
        redirect_uri: z.string().max(2048),
      })
      .strict()
      .parse(request.body);
    return sql.begin(async (tx) => {
      const [row] = await tx<
        { connection_id: string; redirect_uri: string; code_challenge: string; expires_at: Date }[]
      >`SELECT c.connection_id,s.redirect_uri,s.code_challenge,least(g.expires_at,e.expires_at) AS expires_at
        FROM platform_agents a JOIN platform_connections g ON g.agent_id=a.id
        JOIN platform_events e ON e.id=g.event_id
        JOIN platform_codes c ON c.connection_id=g.id
        JOIN platform_connect_sessions s ON s.id=c.session_id
        WHERE c.code_hash=${sha256(input.code)} AND c.consumed_at IS NULL AND c.expires_at>clock_timestamp()
          AND e.organization_id=${org} AND e.closed_at IS NULL AND g.revoked_at IS NULL
          AND least(g.expires_at,e.expires_at)>clock_timestamp()
          AND a.disabled_at IS NULL AND a.paused_at IS NULL
        FOR SHARE OF a,g,e FOR UPDATE OF c`;
      if (
        !row ||
        row.redirect_uri !== input.redirect_uri ||
        createHash('sha256').update(input.code_verifier).digest('base64url') !== row.code_challenge
      )
        throw denied('Invalid authorization code, verifier or callback');
      const token = secret(),
        expires = new Date(Math.min(row.expires_at.getTime(), Date.now() + 3600000));
      await tx`UPDATE platform_codes SET consumed_at=now() WHERE code_hash=${sha256(input.code)}`;
      await tx`INSERT INTO platform_tokens(token_hash,connection_id,expires_at) VALUES (${sha256(token)},${row.connection_id},${expires})`;
      await tx`INSERT INTO site_personal_connections(connection)
        SELECT c.id FROM platform_connections c JOIN websites w ON w.id=c.event_id
        WHERE c.id=${row.connection_id} AND w.phase IN ('test','live') ON CONFLICT DO NOTHING`;
      return {
        access_token: token,
        token_type: 'Bearer',
        connection_id: row.connection_id,
        expires_at: expires,
      };
    });
  });
  for (const audience of ['owner', 'organization'] as const) {
    const orgMode = audience === 'organization';
    app.get(prefix + `/${audience}/connections`, async (request) =>
      connections(
        orgMode
          ? await organization(request.headers.authorization, 'activity.read')
          : await owner(request.headers.authorization),
        orgMode,
        request.query,
      ),
    );
    app.get(prefix + `/${audience}/activity`, async (request) => {
      const subject = orgMode
        ? await organization(request.headers.authorization, 'activity.read')
        : await owner(request.headers.authorization);
      return pageOf(
        await sql`WITH visible AS NOT MATERIALIZED (SELECT d.id,d.connection_id,d.action,d.resource,d.allowed,d.reason,d.created_at FROM platform_decisions d JOIN platform_connections c ON c.id=d.connection_id JOIN platform_agents a ON a.id=c.agent_id JOIN platform_events e ON e.id=c.event_id WHERE ${orgMode ? sql`e.organization_id=${subject}` : sql`a.owner=${subject}`}) ${pageOrder(sql, request.query, 200)}`,
        200,
      );
    });
    app.post<{ Params: { id: string } }>(
      prefix + `/${audience}/connections/:id/revoke`,
      async (request) => {
        const subject = orgMode
            ? await organization(request.headers.authorization, 'connections.revoke')
            : await owner(request.headers.authorization),
          id = uuid.parse(request.params.id);
        const rows =
          await sql`UPDATE platform_connections c SET revoked_at=COALESCE(c.revoked_at,now()) FROM platform_agents a,platform_events e WHERE c.id=${id} AND a.id=c.agent_id AND e.id=c.event_id AND ${orgMode ? sql`e.organization_id=${subject}` : sql`a.owner=${subject}`} RETURNING c.id`;
        if (!rows.length) throw missing();
        return { ok: true };
      },
    );
  }
  app.post<{ Params: { id: string } }>(prefix + '/owner/connections/:id/limit', async (request) => {
    const who = await owner(request.headers.authorization),
      id = uuid.parse(request.params.id);
    const { max_calls } = z
      .object({ max_calls: z.number().int().positive() })
      .strict()
      .parse(request.body);
    const rows =
      await sql`UPDATE platform_connections c SET max_calls=${max_calls} FROM platform_agents a WHERE c.id=${id} AND a.id=c.agent_id AND a.owner=${who} AND c.max_calls>=${max_calls} RETURNING c.id`;
    if (!rows.length) throw invalid('Limits can only be reduced on your own connections');
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>(prefix + '/owner/connections/:id/token', async (request) => {
    const who = await owner(request.headers.authorization),
      id = uuid.parse(request.params.id);
    const token = secret();
    // Keep the eligibility check and issuance under the same locks. Account
    // closure disables the agent before revoking its connections.
    const [issued] = await sql<{ expires_at: Date }[]>`
      INSERT INTO platform_tokens(token_hash,connection_id,expires_at)
      SELECT ${sha256(token)},c.id,least(c.expires_at,e.expires_at,clock_timestamp()+interval '1 hour')
      FROM platform_agents a JOIN platform_connections c ON c.agent_id=a.id
      JOIN platform_events e ON e.id=c.event_id JOIN organizations o ON o.id=e.organization_id
      WHERE c.id=${id} AND a.owner=${who} AND a.disabled_at IS NULL AND a.paused_at IS NULL
        AND e.closed_at IS NULL AND NOT o.disabled AND c.revoked_at IS NULL
        AND least(c.expires_at,e.expires_at)>clock_timestamp() AND c.used_calls<c.max_calls
      FOR SHARE OF a,c,e,o
      RETURNING expires_at`;
    if (!issued) throw missing();
    return { access_token: token, connection_id: id, expires_at: issued.expires_at };
  });
  // Revokes one connection token (RFC 7009 style): always succeeds, so callers learn nothing
  // about tokens that are unknown, expired or belong to another organization.
  app.post(prefix + '/tokens/revoke', async (request) => {
    const org = await authenticateOrg(request.headers.authorization);
    const { access_token } = z
      .object({ access_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
      .strict()
      .parse(request.body);
    await sql`DELETE FROM platform_tokens t USING platform_connections c, platform_events e WHERE t.token_hash=${sha256(access_token)} AND c.id=t.connection_id AND e.id=c.event_id AND e.organization_id=${org}`;
    return { ok: true };
  });
  app.post(prefix + '/authorize', async (request) => {
    const org = await decisions.verifyOrganization(request.headers.authorization);
    const input = z
      .object({
        connection_id: uuid,
        action: permissionSchema,
        resource: z.string().min(1).max(512),
        access_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      })
      .strict()
      .parse(request.body);
    const key = z
      .string()
      .regex(/^[A-Za-z0-9_.:-]{8,128}$/)
      .parse(request.headers['idempotency-key']);
    // Each connection has its own decision budget, so one busy agent cannot deny every other
    // participant (or the organization's own API calls) for the rest of the minute.
    await rateLimit(sql, `authorize:${org}:${input.connection_id}`, decisions.authorizeRateLimit);
    const hash = sha256(JSON.stringify({ action: input.action, resource: input.resource }));
    return sql.begin(async (tx) => {
      const [c] = await tx<
        ConnectionRow[]
      >`SELECT c.*,a.owner,COALESCE(a.disabled_at,a.paused_at) AS disabled_at,e.closed_at,e.organization_id,o.disabled AS organization_disabled FROM platform_connections c JOIN platform_agents a ON a.id=c.agent_id JOIN platform_events e ON e.id=c.event_id JOIN organizations o ON o.id=e.organization_id WHERE c.id=${input.connection_id} AND e.organization_id=${org} FOR UPDATE OF c FOR SHARE OF a,e,o`;
      if (!c) throw missing();
      if ((await tx`SELECT 1 FROM websites WHERE id=${c.event_id}`).length)
        throw denied('Use the scoped website tools for this connection.');
      const [token] =
        await tx`SELECT 1 FROM platform_tokens WHERE token_hash=${sha256(input.access_token)} AND connection_id=${c.id} AND expires_at>now()`;
      if (!token) throw denied('Connection token is invalid or expired');
      const [prior] = await tx<
        { id: string; allowed: boolean; reason: string; input_hash: string }[]
      >`SELECT * FROM platform_decisions WHERE connection_id=${c.id} AND idempotency_key=${key}`;
      if (input.action === 'github:comment' && !prior) {
        const id = randomUUID();
        await tx`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason) VALUES (${id},${c.id},${key},${hash},${input.action},${input.resource},false,'approval_required')`;
        return { decision_id: id, allowed: false, reason: 'approval_required', replay: false };
      }
      if (prior && prior.input_hash !== hash)
        throw invalid('Idempotency key was used for a different action');
      // Never replay an old allow after revocation/expiry. Replays are the same operation, not a new permit.
      if (prior)
        return {
          decision_id: prior.id,
          allowed: input.action !== 'github:comment' && isActive(c) && prior.allowed,
          reason: isActive(c) ? prior.reason : 'inactive',
          replay: true,
        };
      const reason = !isActive(c)
        ? 'inactive'
        : c.resource !== input.resource
          ? 'resource_denied'
          : !c.permissions.includes(input.action)
            ? 'permission_denied'
            : c.used_calls >= c.max_calls
              ? 'limit_reached'
              : 'allowed';
      const allowed = reason === 'allowed',
        id = randomUUID();
      if (allowed)
        await tx`UPDATE platform_connections SET used_calls=used_calls+1 WHERE id=${c.id}`;
      await tx`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason) VALUES (${id},${c.id},${key},${hash},${input.action},${input.resource},${allowed},${reason})`;
      return { decision_id: id, allowed, reason, replay: false };
    });
  });
}
