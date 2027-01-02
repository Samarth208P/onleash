import { admit, capacity, registrationOpen } from './capacity.js';
import { registerTeam } from './team.js';
import { registerActionReviews } from './action-reviews.js';
import { registerGithubSetup } from './github-setup.js';
import { type DashboardAuth } from './workspace-policy.js';
import { pageOrder, pageOf } from './paging.js';
import { registerOwnership, reserveOwnership } from './ownership.js';
import { bearer, freshAccount } from './accounts.js';
import { registerAgents } from './services/agents/index.js';
import { registerActions } from './services/actions/index.js';
import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { TransactionSql } from 'postgres';
import { z } from 'zod';
import {
  managedAgentInput,
  isResearchResource,
  organizationInput,
  type PlatformCapabilities,
  type PlatformJob,
} from '@leash/shared';
import { bounded } from './adapters.js';
import { rateLimit, sha256, type Database } from './database.js';
import { ApiError } from './errors.js';
import type { PlatformRuntime } from './services/platform-runtime.js';

type Query = Database | TransactionSql;
export interface WorkflowOptions {
  githubLogin?: boolean;
  runtime?: PlatformRuntime | undefined;
  qualification?: PlatformCapabilities['qualification'] | undefined;
}
const uuid = z.string().uuid();
const idempotency = z.string().regex(/^[A-Za-z0-9_.:-]{8,128}$/);
const tokenInput = z
  .object({ connection_id: uuid, access_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
  .strict();
const missing = () => new ApiError(404, 'not_found', 'Not found or no longer available');
const denied = (reason: string) => new ApiError(403, 'denied', reason);
export interface ResearchGrant {
  id: string;
  agent_id: string;
  organization_id: string;
  resource: string;
  permissions: string[];
  used_calls: number;
  max_calls: number;
  expires_at: Date;
  revoked_at: Date | null;
  disabled_at: Date | null;
  closed_at: Date | null;
  organization_disabled: boolean;
  managed: boolean;
  runtime_id: string;
  endpoint: string;
  public_key: string;
}
export async function researchGrant(sql: Query, id: string, org: string) {
  const [grant] = await sql<
    ResearchGrant[]
  >`SELECT c.*, e.organization_id, a.managed, coalesce(a.runtime_id,a.id) AS runtime_id, a.endpoint, a.public_key, coalesce(a.disabled_at,a.paused_at) AS disabled_at, e.closed_at, o.disabled AS organization_disabled
    FROM platform_connections c JOIN platform_agents a ON a.id=c.agent_id
    JOIN platform_events e ON e.id=c.event_id JOIN organizations o ON o.id=e.organization_id
    WHERE c.id=${id} AND e.organization_id=${org} FOR UPDATE OF c FOR SHARE OF a,e,o`;
  return grant;
}
export function researchGrantActive(grant: ResearchGrant | undefined): grant is ResearchGrant {
  return (
    !!grant &&
    !grant.revoked_at &&
    !grant.disabled_at &&
    !grant.closed_at &&
    !grant.organization_disabled &&
    grant.expires_at > new Date() &&
    grant.managed &&
    grant.permissions.includes('research:run') &&
    isResearchResource(grant.resource)
  );
}
export async function researchTokenActive(sql: Query, connection: string, hash: string) {
  const rows =
    await sql`SELECT token_hash FROM platform_tokens WHERE token_hash=${hash} AND connection_id=${connection} AND expires_at>now() FOR SHARE`;
  return rows.length > 0;
}
export function jobView(row: Record<string, unknown>, includeResult = false): PlatformJob {
  return {
    id: row.id as string,
    connection_id: row.connection_id as string,
    agent_id: row.agent_id as string,
    repo: row.repo as string,
    state: row.state as PlatformJob['state'],
    created_at: new Date(row.created_at as string).toISOString(),
    updated_at: new Date(row.updated_at as string).toISOString(),
    result: includeResult ? (row.result as PlatformJob['result']) : null,
    error: row.error as string | null,
  };
}

/** Owns organization onboarding and durable read-only execution. It never dispatches chain writes. */
export function registerPlatformWorkflows(
  app: FastifyInstance,
  sql: Database,
  auth: {
    owner: (
      header?: string,
      bucket?: 'owner' | 'export' | 'notifications' | 'roster',
    ) => Promise<string>;
    organization: DashboardAuth;
    integration: (header?: string) => Promise<string>;
  },
  options: WorkflowOptions,
) {
  registerAgents(app, sql, auth.owner, options.runtime);
  registerActions(app, sql, auth);
  registerTeam(app, sql, auth.owner);
  registerActionReviews(app, sql, auth.owner);
  registerGithubSetup(app, sql, auth.owner);
  registerOwnership(app, sql, auth.owner);
  const base = '/v1/platform';
  app.get(base + '/capabilities', async (): Promise<PlatformCapabilities> => {
    const state = capacity();
    const registration = registrationOpen() && state !== 'limited';
    return {
      capacity: state,
      github_login: options.githubLogin === true,
      organization_signup: registration,
      managed_agents: !!options.runtime && registration,
      research_jobs: !!options.runtime && state !== 'limited' && state !== 'reduced',
      qualification: options.qualification ?? { github: false, runtime: false, chain_reads: false },
    };
  });
  app.get(base + '/organizations', async (request) => {
    const owner = await auth.owner(request.headers.authorization);
    return {
      archived:
        await sql`SELECT o.id AS organization_id,o.name,o.archived_at FROM organizations o JOIN platform_memberships m ON m.organization_id=o.id WHERE o.archived_at IS NOT NULL AND m.subject=${owner} AND m.role='owner' ORDER BY o.archived_at DESC`,
      transfers:
        await sql`SELECT t.organization_id,t.id,t.expires_at,s.id AS sender,r.id AS recipient
        FROM platform_transfers t JOIN organizations o ON o.id=t.organization_id
        JOIN platform_accounts s ON s.subject=t.sender JOIN platform_accounts r ON r.subject=t.recipient
        WHERE NOT o.disabled AND t.expires_at>clock_timestamp() AND (t.sender=${owner} OR t.recipient=${owner})`,
      account_id: (await sql`SELECT id FROM platform_accounts WHERE subject=${owner}`)[0]?.id,
      items: await sql`SELECT o.id AS organization_id,o.name,m.role FROM organizations o
          JOIN platform_memberships m ON m.organization_id=o.id
          WHERE m.subject=${owner} AND NOT o.disabled
          ORDER BY m.created_at,o.id`,
    };
  });
  app.post(base + '/organizations', async (request, reply) => {
    const owner = await auth.owner(request.headers.authorization);
    const { name } = organizationInput.parse(request.body);
    const result = await sql.begin(async (tx) => {
      admit('registration');
      await reserveOwnership(tx, owner);
      await freshAccount(tx, sha256(bearer(request.headers.authorization)));
      const id = randomUUID(),
        apiKey = `leash_${randomBytes(32).toString('base64url')}`;
      await tx`INSERT INTO organizations(id,name,api_key_hash) VALUES (${id},${name},${sha256(apiKey)})`;
      await tx`INSERT INTO platform_memberships(subject,organization_id,role) VALUES (${owner},${id},'owner')`;
      return { organization_id: id, name, api_key: apiKey };
    });
    return reply.code(201).send(result);
  });
  app.post<{ Params: { id: string } }>(base + '/organizations/:id/session', async (request) => {
    const owner = await auth.owner(request.headers.authorization),
      id = uuid.parse(request.params.id);
    return sql.begin(async (tx) => {
      const token = randomBytes(32).toString('base64url');
      const [session] =
        await tx`INSERT INTO platform_sessions(token_hash,owner,expires_at,parent_session_id)
        SELECT ${sha256(token)},${'org:' + id},least(s.expires_at, now()+interval '1 hour'),s.id
        FROM platform_sessions s JOIN platform_memberships m ON m.subject=s.owner
        JOIN organizations o ON o.id=m.organization_id
        WHERE s.token_hash=${sha256(bearer(request.headers.authorization))} AND s.owner=${owner}
          AND s.role='owner' AND s.expires_at>now()
          AND m.organization_id=${id} AND NOT o.disabled FOR SHARE OF m,o,s
        RETURNING expires_at`;
      if (!session) throw missing();
      return { token, organization_id: id, expires_at: session.expires_at };
    });
  });
  app.post(base + '/agents/managed', async (request, reply) => {
    const owner = await auth.owner(request.headers.authorization);
    const input = managedAgentInput.parse(request.body),
      key = idempotency.parse(request.headers['idempotency-key']);
    const hash = sha256(JSON.stringify(input));
    if (!options.runtime)
      throw new ApiError(503, 'unavailable', 'Managed runtime is not configured');
    const runtime = options.runtime;
    const result = await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`managed:${owner}`},0))`;
      const [prior] =
        await tx`SELECT a.*, op.input_hash FROM platform_agent_operations op JOIN platform_agents a ON a.id=op.agent_id WHERE op.owner=${owner} AND op.idempotency_key=${key}`;
      if (prior) {
        if (prior.input_hash !== hash)
          throw new ApiError(
            409,
            'conflict',
            'Idempotency key was used for different agent details',
          );
        if (prior.disabled_at)
          throw new ApiError(409, 'conflict', 'This agent was permanently disabled');
        const agent = { ...prior };
        delete agent.input_hash;
        delete agent.owner;
        return agent;
      }
      admit('registration');
      const [count] = await tx<
        { count: number }[]
      >`SELECT count(*)::int AS count FROM platform_agents WHERE owner=${owner} AND managed`;
      if ((count?.count ?? 0) >= 10)
        throw new ApiError(429, 'limit_reached', 'Managed agent limit reached for this owner');
      const id = randomUUID();
      let registration;
      try {
        registration = await bounded((signal) => runtime.provision(id, signal));
      } catch {
        throw new ApiError(
          503,
          'unavailable',
          'Managed runtime could not prove key control. Retry with the same operation.',
        );
      }
      const [agent] =
        await tx`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key,managed)
        VALUES (${id},${owner},${input.name},${input.description},${registration.endpoint},${registration.public_key},true)
        RETURNING id,name,description,endpoint,public_key,managed,created_at,disabled_at`;
      await tx`INSERT INTO platform_agent_operations(owner,idempotency_key,input_hash,agent_id) VALUES (${owner},${key},${hash},${id})`;
      return agent;
    });
    return reply.code(201).send(result);
  });
  app.post(base + '/jobs', async (request, reply) => {
    const org = await auth.integration(request.headers.authorization),
      input = tokenInput.parse(request.body);
    const key = idempotency.parse(request.headers['idempotency-key']);
    await rateLimit(sql, `research:${org}`, 30);
    if (!options.runtime)
      throw new ApiError(503, 'unavailable', 'Research runtime is not configured');
    const result = await sql.begin(async (tx) => {
      const grant = await researchGrant(tx, input.connection_id, org);
      if (!grant) throw missing();
      if (!(await researchTokenActive(tx, grant.id, sha256(input.access_token))))
        throw denied('Connection token is invalid or expired');
      if (!researchGrantActive(grant))
        throw denied(
          'An active managed-agent connection with research:run and a GitHub resource is required',
        );
      const [prior] =
        await tx`SELECT * FROM platform_jobs WHERE connection_id=${grant.id} AND idempotency_key=${key}`;
      if (prior) return jobView(prior, true);
      admit('research');
      if (grant.used_calls >= grant.max_calls) throw denied('Connection call limit reached');
      const [pending] = await tx<
        { count: number }[]
      >`SELECT count(*)::int AS count FROM platform_jobs WHERE connection_id=${grant.id} AND state IN ('queued','running')`;
      if ((pending?.count ?? 0) >= 3)
        throw new ApiError(429, 'busy', 'Three jobs are already pending for this connection');
      const id = randomUUID(),
        decision = randomUUID(),
        expires = new Date(Math.min(grant.expires_at.getTime(), Date.now() + 600000));
      await tx`UPDATE platform_connections SET used_calls=used_calls+1 WHERE id=${grant.id}`;
      await tx`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason)
        VALUES (${decision},${grant.id},${'job:' + sha256(key)},${sha256(JSON.stringify({ action: 'research:run', resource: grant.resource }))},'research:run',${grant.resource},true,'allowed')`;
      const [row] =
        await tx`INSERT INTO platform_jobs(id,organization_id,connection_id,agent_id,decision_id,token_hash,idempotency_key,repo,state,expires_at)
        VALUES (${id},${org},${grant.id},${grant.agent_id},${decision},${sha256(input.access_token)},${key},${grant.resource.slice(7)},'queued',${expires}) RETURNING *`;
      return jobView(row!);
    });
    return reply.code(202).send(result);
  });
  app.get(base + '/jobs', async (request) => {
    const org = await auth.organization(request.headers.authorization, 'activity.read');
    const rows =
      await sql`WITH visible AS NOT MATERIALIZED (SELECT * FROM platform_jobs WHERE organization_id=${org}) ${pageOrder(sql, request.query, 100)}`;
    const page = pageOf(rows, 100);
    return { ...page, items: page.items.map((row) => jobView(row)) };
  });
  app.get(base + '/owner/jobs', async (request) => {
    const owner = await auth.owner(request.headers.authorization);
    const rows =
      await sql`WITH visible AS NOT MATERIALIZED (SELECT j.* FROM platform_jobs j JOIN platform_agents a ON a.id=j.agent_id WHERE a.owner=${owner}) ${pageOrder(sql, request.query, 100)}`;
    const page = pageOf(rows, 100);
    return { ...page, items: page.items.map((row) => jobView(row, true)) };
  });
  app.get<{ Params: { id: string } }>(base + '/jobs/:id', async (request) => {
    const org = await auth.organization(request.headers.authorization, 'activity.read'),
      id = uuid.parse(request.params.id);
    const [row] = await sql`SELECT * FROM platform_jobs WHERE id=${id} AND organization_id=${org}`;
    if (!row) throw missing();
    return jobView(row);
  });
  app.post<{ Params: { id: string } }>(base + '/jobs/:id/result', async (request) => {
    const org = await auth.integration(request.headers.authorization),
      id = uuid.parse(request.params.id),
      input = tokenInput.parse(request.body);
    return sql.begin(async (tx) => {
      const grant = await researchGrant(tx, input.connection_id, org);
      if (
        !researchGrantActive(grant) ||
        !(await researchTokenActive(tx, input.connection_id, sha256(input.access_token)))
      )
        throw denied('Connection is inactive or its token expired');
      const [row] =
        await tx`SELECT * FROM platform_jobs WHERE id=${id} AND organization_id=${org} AND connection_id=${input.connection_id}`;
      if (!row) throw missing();
      return jobView(row, true);
    });
  });
  app.post<{ Params: { id: string } }>(base + '/owner/jobs/:id/cancel', async (request) => {
    const owner = await auth.owner(request.headers.authorization),
      id = uuid.parse(request.params.id);
    const rows =
      await sql`UPDATE platform_jobs j SET state='cancelled',error='owner_cancelled',result=NULL,lease_token=NULL,lease_until=NULL,updated_at=now()
      FROM platform_agents a WHERE j.id=${id} AND a.id=j.agent_id AND a.owner=${owner} AND j.state IN ('queued','running') RETURNING j.id`;
    if (!rows.length) throw missing();
    return { ok: true };
  });
}
