import { changeNotification, notificationSettings } from './notifications.js';
import { planSnapshot, workspaceTrends } from './plan.js';
import { registerGithubWebhook } from './github-webhook.js';
import { deadDeliveries, retryDelivery } from './outbox.js';
import { workspaceAccess } from './workspace-policy.js';
import { registerPlatform } from './platform.js';
import type { WorkflowOptions } from './platform-workflows.js';
import { runtimeMetrics } from './metrics.js';
import { acceptApproval, issueApproval, requireApproval } from './services/approvals.js';
import { loadChainPlan, type ChainPlanConfig } from './services/chain-plan.js';
import { approvalTypedData, newChainOpening } from '@leash/identity';
import { verifyConsentSignature } from '@leash/operator';
import { createReadinessCheck } from './readiness.js';
import { createHmac, randomUUID } from 'node:crypto';
import Fastify, { LogController, type FastifyInstance, type FastifyReply } from 'fastify';
import rateLimitPlugin from '@fastify/rate-limit';
import { edgeHeader, sourceHeader, type vercelIngress } from '@leash/shared/ingress';
import { z, ZodError } from 'zod';
import {
  addressSchema,
  createRequestSchema,
  refreshSchema,
  walletRoleSchema,
  type SignedEnvelope,
  type CheckName,
  type CheckOutcome,
} from '@leash/shared';
import {
  assertAgentPublicKey,
  createChallenge,
  createResultSigner,
  verifyChallenge,
  verifyResult,
  type Challenge,
} from '@leash/identity';
import { bounded, unavailable, type Adapters, type OperationContext } from './adapters.js';
import {
  assertMigrationReady,
  jsonValue,
  rateLimit,
  requestView,
  sha256,
  type Database,
  type RequestRow,
} from './database.js';
import { ApiError } from './errors.js';
import { validateOutcome } from './outcomes.js';

declare module 'fastify' {
  interface FastifyRequest {
    rateSource: string;
  }
}

export interface AppOptions {
  ingress?: ReturnType<typeof vercelIngress>;
  sql: Database;
  databaseReady?: (signal: AbortSignal) => Promise<void>;
  signingKey: string;
  setupSecret: string;
  publicUrl: string;
  chainConfig?: Omit<ChainPlanConfig, 'PUBLIC_API_URL'>;
  adapters?: Adapters;
  githubLogin?:
    { clientId: string; clientSecret: string; webOrigin?: string | undefined } | undefined;
  workflows?: WorkflowOptions;
  organizationRateLimit?: number;
  /** Decisions per connection per minute; separate from the organization's management bucket. */
  authorizeRateLimit?: number;
  logger?: boolean;
}
const idSchema = z.string().uuid();
const idempotencySchema = z
  .string()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9_.:-]+$/);
const consentSchema = z
  .object({
    statement: z.string().min(1).max(10000),
    signature: z.string().min(1).max(4096),
    operator: addressSchema,
  })
  .strict();
const verifySchema = z
  .object({ challenge_id: idSchema, signature: z.string().min(1).max(4096) })
  .strict();
const participantNames: CheckName[] = [
  'operator_consent',
  'github_access',
  'agent_wallet_control',
  'agent_control',
];

export function consentStatement(row: RequestRow) {
  return [
    'Leash onboarding consent v1',
    `Organization: ${row.organization_id}`,
    `Request: ${row.id}`,
    `Scope digest (SHA-256): ${row.input_hash}`,
    `Action: ${row.input.action}`,
    `Repository: ${row.input.resource_scope.repo}`,
    `Checks: ${row.input.checks.join(', ')}`,
    `Deadline: ${row.deadline.toISOString()}`,
    'I authorize the stated read-only repository onboarding and sharing its check results with this organization.',
    'This statement does not approve public metadata publication or wallet transactions.',
  ].join('\n');
}
function revocationStatement(row: RequestRow, origin: string) {
  return [
    'Leash consent withdrawal v1',
    `Audience: ${origin}`,
    `Organization: ${row.organization_id}`,
    `Request: ${row.id}`,
    `Scope digest (SHA-256): ${row.input_hash}`,
    'I withdraw onboarding consent. Stop future checks and signing for this request.',
    'This cannot remove public chain records or undo transactions already sent.',
  ].join('\n');
}
export function buildApp(options: AppOptions) {
  if (Buffer.byteLength(options.setupSecret) < 32)
    throw new Error('Setup secret must be at least 32 bytes');
  const publicUrl = new URL(options.publicUrl);
  if (
    !(
      publicUrl.protocol === 'https:' ||
      (publicUrl.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(publicUrl.hostname))
    ) ||
    publicUrl.username ||
    publicUrl.password ||
    publicUrl.search ||
    publicUrl.hash ||
    publicUrl.pathname !== '/'
  )
    throw new Error('PUBLIC_API_URL must be an HTTPS origin (loopback HTTP allowed locally)');
  const signer = createResultSigner(options.signingKey);
  function responseHeaders(reply: FastifyReply, requestId: string) {
    reply
      .header('X-Request-Id', requestId)
      .header('Cache-Control', 'no-store')
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Content-Type-Options', 'nosniff');
  }
  const app = Fastify({
    // Router errors bypass onSend and the normal error handler. Never echo capability paths.
    frameworkErrors(error, request, reply: FastifyReply) {
      const status = error.statusCode ?? 500;
      responseHeaders(reply, request.id);
      reply.code(status).send({
        error:
          status >= 500
            ? { code: 'internal_error', message: 'Request could not be processed' }
            : { code: 'invalid_request', message: 'Invalid request' },
        request_id: request.id,
      });
    },
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    bodyLimit: 32_768,
    requestTimeout: 30_000,
    connectionTimeout: 10_000,
    trustProxy: false,
    logController: new LogController({ disableRequestLogging: true }),
    logger: options.logger
      ? {
          redact: [
            'req.headers.authorization',
            'req.headers["x-onleash-rate-source"]',
            'req.url',
            'req.body',
            'res.headers.location',
          ],
        }
      : false,
  });
  app.decorateRequest('rateSource', '');
  app.addHook('onRequest', async (request) => {
    const edge = request.headers[edgeHeader];
    const proof = request.headers[sourceHeader];
    request.rateSource =
      options.ingress?.resolve(
        typeof edge === 'string' ? edge : undefined,
        typeof proof === 'string' ? proof : undefined,
        request.method,
        request.url,
      ) ?? request.ip;
  });
  void app.register(rateLimitPlugin, {
    max: 120,
    timeWindow: '1 minute',
    ...(options.ingress ? { keyGenerator: (request) => request.rateSource } : {}),
  });
  app.setNotFoundHandler((request, reply) =>
    reply
      .code(404)
      .send({ error: { code: 'not_found', message: 'Route unavailable' }, request_id: request.id }),
  );
  app.addHook('onResponse', async (request, reply) => {
    // Use only registered templates. Raw paths can contain setup capabilities.
    const route = request.routeOptions.url;
    const statusCode = reply.statusCode;
    const entry = {
      requestId: request.id,
      operation: route ? request.method + ' ' + route : 'unmatched',
      statusCode,
      latencyMs: Math.round(reply.elapsedTime),
      outcome:
        statusCode >= 500
          ? 'error'
          : statusCode >= 400
            ? 'rejected'
            : statusCode >= 300
              ? 'redirect'
              : 'success',
    };
    if (statusCode >= 500) app.log.error(entry, 'Request completed');
    else app.log.info(entry, 'Request completed');
  });
  app.addHook('onSend', async (request, reply) => {
    responseHeaders(reply, request.id);
  });
  app.setErrorHandler((error, request, reply) => {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'PDA01')
      return reply.code(403).send({
        error: { code: 'denied', message: 'Account unavailable.' },
        request_id: request.id,
      });
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'PWS01')
      return reply.code(403).send({
        error: {
          code: 'workspace_suspended',
          message:
            'This workspace is temporarily suspended. You can review history and revoke access.',
        },
        request_id: request.id,
      });
    if (error instanceof ZodError)
      return reply.code(400).send({
        error: {
          code: 'invalid_request',
          message: 'Invalid request',
          fields: error.issues.map((issue) => issue.path.join('.')),
        },
        request_id: request.id,
      });
    if (error instanceof ApiError) {
      if (error.statusCode === 429) reply.header('Retry-After', '60');
      return reply
        .code(error.statusCode)
        .send({ error: { code: error.code, message: error.message }, request_id: request.id });
    }
    const status =
      typeof error === 'object' && error !== null && 'statusCode' in error
        ? Number(error.statusCode)
        : 500;
    // Do not log SQL parameters, capability URLs, provider messages or body data.
    return reply.code(status >= 400 && status < 500 ? status : 500).send({
      error: {
        code: status === 429 ? 'rate_limited' : status < 500 ? 'invalid_request' : 'internal_error',
        message: status < 500 ? 'Request rejected' : 'Request could not be processed',
      },
      request_id: request.id,
    });
  });
  // The limiter installs an onRoute hook during plugin startup. Register routes after it.
  void app.register(async (server) => registerRoutes(server, options, publicUrl, signer));
  return app;
}

function registerRoutes(
  app: FastifyInstance,
  options: AppOptions,
  publicUrl: URL,
  signer: ReturnType<typeof createResultSigner>,
) {
  const { sql } = options;
  const adapters = options.adapters ?? {};
  const tokenFor = (id: string) =>
    createHmac('sha256', options.setupSecret).update(`leash.setup.v1:${id}`).digest('base64url');
  registerGithubWebhook(app, sql);
  const verifyOrganization = async (authorization: string | undefined) => {
    if (!authorization?.startsWith('Bearer ') || authorization.length > 256)
      throw new ApiError(401, 'unauthorized', 'A valid organization API key is required');
    const [org] = await sql<
      { id: string }[]
    >`SELECT id FROM organizations WHERE api_key_hash = ${sha256(authorization.slice(7))} AND disabled = false`;
    if (!org) throw new ApiError(401, 'unauthorized', 'A valid organization API key is required');
    return org.id;
  };
  const authenticate = async (authorization: string | undefined) => {
    const id = await verifyOrganization(authorization);
    await rateLimit(sql, `org:${id}`, options.organizationRateLimit ?? 60);
    return id;
  };
  const { authenticateDashboard, authorize } = workspaceAccess(
    sql,
    verifyOrganization,
    options.organizationRateLimit ?? 60,
  );
  app.get('/v1/platform/organization/context', async (request) => {
    const { id, name, role, custom_role } = await authorize(
      request.headers.authorization,
      'events.read',
    );
    return {
      organization_id: id,
      name,
      role,
      ...(custom_role ? { custom_role } : {}),
      usage: role === 'member' ? undefined : await planSnapshot(sql, id),
      notifications: role === 'owner' ? await notificationSettings(sql, id) : undefined,
      trends_available:
        role !== 'member' && process.env.ONLEASH_WORKSPACE_ANALYTICS === 'true' ? true : undefined,
    };
  });
  app.post('/v1/platform/organization/notifications', async (request) => {
    const header = request.headers.authorization;
    const { id } = await authorize(header, 'notifications.manage');
    return changeNotification(sql, id, header!, request.body);
  });
  app.get('/v1/platform/organization/usage-trends', async (request) => {
    const { id } = await authorize(request.headers.authorization, 'usage.read');
    if (process.env.ONLEASH_WORKSPACE_ANALYTICS !== 'true')
      throw new ApiError(404, 'not_found', 'Usage trends are unavailable');
    return workspaceTrends(sql, id);
  });
  registerPlatform(app, sql, publicUrl.origin, authenticate, {
    websiteKey: (id) =>
      createHmac('sha256', options.setupSecret)
        .update('onleash.website.v1:' + id)
        .digest('base64url'),
    authenticateDashboard,
    verifyOrganization,
    authorizeRateLimit: options.authorizeRateLimit ?? 60,
    githubLogin: options.githubLogin,
    workflows: options.workflows,
  });
  const owned = async (orgId: string, id: string) => {
    idSchema.parse(id);
    const [row] = await sql<
      RequestRow[]
    >`SELECT * FROM agent_requests WHERE id = ${id} AND organization_id = ${orgId} AND input IS NOT NULL`;
    if (!row) throw new ApiError(404, 'not_found', 'Request not found');
    return row;
  };
  const participant = async (token: string, access: 'write' | 'view' | 'withdraw' = 'write') => {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token))
      throw new ApiError(404, 'not_found', 'Setup link not found or expired');
    const [row] = await sql<
      RequestRow[]
    >`SELECT r.* FROM agent_requests r JOIN organizations o ON o.id = r.organization_id
      WHERE setup_token_hash = ${sha256(token)} AND (${access === 'withdraw'} OR setup_expires_at > now()) AND deadline > now() AND o.disabled = false`;
    if (!row) throw new ApiError(404, 'not_found', 'Setup link not found or expired');
    await rateLimit(sql, `participant:${row.id}`, 30);
    if (
      access === 'write' &&
      (
        await sql`SELECT 1 FROM consent_records WHERE request_id=${row.id} AND revoked_at IS NOT NULL`
      ).length
    )
      throw new ApiError(409, 'consent_revoked', 'Consent has been withdrawn');
    return row;
  };
  const context = (row: RequestRow, operation: string, signal: AbortSignal): OperationContext => ({
    requestId: row.id,
    organizationId: row.organization_id,
    operationId: `${row.id}:${operation}`,
    input: row.input,
    signal,
  });
  const saveParticipant = async (
    row: RequestRow,
    name: CheckName | null,
    outcome: CheckOutcome,
    proof?: Challenge,
  ) => {
    await sql.begin(async (tx) => {
      const [locked] = await tx<
        RequestRow[]
      >`SELECT * FROM agent_requests WHERE id = ${row.id} FOR UPDATE`;
      if (
        !locked ||
        locked.latest_run_id ||
        locked.deadline <= new Date() ||
        locked.setup_expires_at <= new Date()
      )
        throw new ApiError(
          409,
          'request_locked',
          'Participant actions are closed for this request',
        );
      if (
        (
          await tx`SELECT 1 FROM consent_records WHERE request_id=${row.id} AND revoked_at IS NOT NULL`
        ).length
      )
        throw new ApiError(409, 'consent_revoked', 'Consent has been withdrawn');
      if (proof) {
        const [current] = await tx<
          { data: { challenge_id: string } }[]
        >`SELECT data FROM steps WHERE request_id = ${row.id} AND name = ${`challenge:${proof.kind}`}`;
        if (current?.data.challenge_id !== proof.id)
          throw new ApiError(409, 'challenge_replaced', 'A newer challenge has replaced this one');
        if (proof.kind === 'wallet' && outcome.result === 'verified') {
          await tx`INSERT INTO steps(request_id, name, data) VALUES (${row.id}, ${`wallet:${proof.role}`}, ${tx.json({ role: proof.role, chain_id: 11155111, address: proof.subject })}) ON CONFLICT(request_id, name) DO UPDATE SET data = EXCLUDED.data`;
        }
      }
      if (name)
        await tx`INSERT INTO participant_checks(request_id, name, outcome) VALUES (${row.id}, ${name}, ${tx.json(jsonValue(outcome))})
          ON CONFLICT(request_id, name) DO UPDATE SET outcome = EXCLUDED.outcome`;
    });
  };
  const maybeStart = async (row: RequestRow) => {
    await sql.begin(async (tx) => {
      const [locked] = await tx<
        RequestRow[]
      >`SELECT * FROM agent_requests WHERE id = ${row.id} FOR UPDATE`;
      if (!locked || locked.latest_run_id || locked.deadline <= new Date()) return;
      const observations = await tx<
        { name: CheckName; outcome: CheckOutcome }[]
      >`SELECT name, outcome FROM participant_checks WHERE request_id = ${row.id}`;
      const required = participantNames.filter(
        (name) =>
          row.input.checks.includes(name) &&
          !(name === 'agent_control' && row.input.action === 'provision'),
      );
      if (
        !required.every((name) =>
          observations.some(
            (item) =>
              item.name === name &&
              item.outcome.result === 'verified' &&
              (!item.outcome.expires_at || Date.parse(item.outcome.expires_at) > Date.now()),
          ),
        )
      )
        return;
      const runId = randomUUID();
      await tx`INSERT INTO check_runs(id, request_id, checks, idempotency_key, input_hash) VALUES (${runId}, ${row.id}, ${tx.json(row.input.checks)}, 'initial', ${sha256(JSON.stringify(row.input.checks))})`;
      await tx`UPDATE agent_requests SET latest_run_id = ${runId}, state = 'provisioning' WHERE id = ${row.id}`;
    });
  };
  app.get('/health', async () => ({ status: 'ok' }));
  const checkReadiness = createReadinessCheck(
    options.databaseReady ?? ((signal) => assertMigrationReady(sql, signal)),
  );
  app.get('/ready', async (_request, reply) => {
    try {
      await checkReadiness();
      return { status: 'ready', integrations: 'adapters_required' };
    } catch {
      return reply.code(503).send({ status: 'unavailable' });
    }
  });
  // The envelope signature proves possession. Never return request or operator details here.
  app.post('/v1/result-status', async (request, reply) => {
    const proof = z
      .object({
        request_id: idSchema,
        run_id: idSchema,
        signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
      })
      .strict()
      .parse(request.body);
    const [match] = await sql<
      { organization_id: string; result: SignedEnvelope }[]
    >`SELECT a.organization_id,r.result FROM agent_requests a JOIN organizations o ON o.id=a.organization_id
      JOIN check_runs r ON r.id=a.latest_run_id AND r.request_id=a.id JOIN consent_records c ON c.request_id=a.id AND c.organization_id=o.id
      WHERE a.id=${proof.request_id} AND r.id=${proof.run_id} AND r.result->>'signature'=${proof.signature} AND r.state='completed'
      AND a.state='completed' AND NOT o.disabled AND a.deadline>now() AND c.revoked_at IS NULL AND c.expires_at>now()`;
    let current = false;
    if (match) {
      try {
        const payload = verifyResult(match.result, signer.jwks, {
          organizationId: match.organization_id,
          requestId: proof.request_id,
          requiredChecks: [],
          maxAgeMs: Number.POSITIVE_INFINITY,
        });
        current = payload.run_id === proof.run_id && payload.state === 'completed';
      } catch {
        /* Expired, malformed, or signed by a retired key. */
      }
    }
    return reply.header('Cache-Control', 'no-store').send({ current });
  });
  app.get('/.well-known/leash-keys', async () => signer.jwks);
  app.post('/v1/agent-requests', async (request, reply) => {
    const orgId = await authenticateDashboard(
      request.headers.authorization,
      'qualification.manage',
    );
    const key = idempotencySchema.parse(request.headers['idempotency-key']);
    const keyDigest = sha256(orgId + ':' + key);
    const input = createRequestSchema.parse(request.body);
    const hash = sha256(JSON.stringify(input));
    // Replay lookup precedes time validation so a successful create can be retried after its deadline.
    type Replay = Pick<RequestRow, 'id' | 'organization_id' | 'input_hash' | 'setup_expires_at'> & {
      expired: boolean;
    };
    const lookup = async () =>
      (
        await sql<
          Replay[]
        >`SELECT id,organization_id,input_hash,setup_expires_at,input IS NULL AS expired
        FROM agent_requests WHERE organization_id = ${orgId} AND key_digest = ${keyDigest}`
      )[0];
    let row = await lookup();
    let created = false;
    if (!row) {
      const deadline = Date.parse(input.deadline);
      if (deadline <= Date.now() || deadline > Date.now() + 30 * 86400_000)
        throw new ApiError(400, 'invalid_deadline', 'Deadline must be in the next 30 days');
      if (input.existing_agent?.signing_key) {
        try {
          assertAgentPublicKey(input.existing_agent.signing_key);
        } catch {
          throw new ApiError(400, 'invalid_key', 'An Ed25519 public key is required');
        }
      }
      const id = randomUUID();
      const expiry = new Date(Math.min(deadline, Date.now() + 3600_000));
      const inserted = await sql.begin(async (tx) => {
        const rows =
          await tx`INSERT INTO agent_requests(id, organization_id, input, state, idempotency_key, input_hash, setup_token_hash, setup_expires_at, deadline)
        VALUES (${id}, ${orgId}, ${tx.json(jsonValue(input))}, 'participant_action_required', ${key}, ${hash}, ${sha256(tokenFor(id))}, ${expiry}, ${new Date(deadline)}) ON CONFLICT(organization_id, key_digest) DO NOTHING RETURNING id`;
        if (
          rows.length &&
          (input.checks.includes('ens_binding') || input.checks.includes('account_policy'))
        )
          await tx`INSERT INTO steps(request_id,name,data) VALUES (${id},'chain-privacy-v1',${tx.json({ opening: newChainOpening() })})`;
        return rows;
      });
      created = inserted.length === 1;
      row = await lookup();
    }
    if (!row || row.input_hash !== hash)
      throw new ApiError(
        409,
        'idempotency_conflict',
        'Idempotency-Key was used with different input',
      );
    if (row.expired) throw new ApiError(410, 'expired', 'Request content has expired');
    return reply.code(created ? 201 : 200).send({
      ...(await requestView(sql, row)),
      setup_url: `${publicUrl.origin}/participant/${tokenFor(row.id)}`,
      setup_expires_at: row.setup_expires_at.toISOString(),
    });
  });
  app.get('/v1/webhook-deliveries/dead', async (request, reply) => {
    const org = await authenticateDashboard(request.headers.authorization, 'qualification.manage');
    const { limit, before } = z
      .object({
        limit: z.coerce.number().int().min(1).max(100).default(25),
        before: idSchema.optional(),
      })
      .strict()
      .parse(request.query);
    return reply
      .header('Cache-Control', 'no-store')
      .send(await deadDeliveries(sql, org, limit, before));
  });
  app.post<{ Params: { id: string } }>(
    '/v1/webhook-deliveries/:id/retry',
    async (request, reply) => {
      const org = await authenticateDashboard(
        request.headers.authorization,
        'qualification.manage',
      );
      z.object({ confirm: z.literal(true) })
        .strict()
        .parse(request.body);
      const id = idSchema.parse(request.params.id);
      await retryDelivery(sql, org, id, signer.jwks);
      return reply.code(202).send({ delivery_id: id, state: 'pending' });
    },
  );
  app.get('/v1/agent-requests', async (request) => {
    const orgId = await authenticateDashboard(
      request.headers.authorization,
      'qualification.manage',
    );
    const query = z
      .object({
        limit: z.coerce.number().int().min(1).max(100).default(25),
        before: idSchema.optional(),
      })
      .strict()
      .parse(request.query);
    const anchor = query.before ? await owned(orgId, query.before) : null;
    const rows = await sql<
      RequestRow[]
    >`SELECT * FROM agent_requests WHERE organization_id = ${orgId} AND input IS NOT NULL
      ${anchor ? sql`AND (created_at, id) < (SELECT created_at, id FROM agent_requests WHERE id = ${anchor.id} AND organization_id = ${orgId})` : sql``}
      ORDER BY created_at DESC, id DESC LIMIT ${query.limit + 1}`;
    // Keep one list request from queuing a transaction for every item on the shared pool.
    const items = [];
    for (let i = 0; i < Math.min(query.limit, rows.length); i += 3) {
      const batch = rows.slice(i, Math.min(i + 3, query.limit));
      items.push(...(await Promise.all(batch.map((row) => requestView(sql, row)))));
    }
    return {
      items,
      next_cursor: rows.length > query.limit ? rows[query.limit - 1]?.id : null,
    };
  });
  app.get<{ Params: { requestId: string } }>('/v1/agent-requests/:requestId', async (request) => {
    const row = await owned(
      await authenticateDashboard(request.headers.authorization, 'qualification.manage'),
      request.params.requestId,
    );
    const view = await requestView(sql, row);
    const [run] =
      view.latest_run_id && view.state !== 'provisioning'
        ? await sql<
            { result: unknown }[]
          >`SELECT result FROM check_runs WHERE id = ${view.latest_run_id} AND request_id=${row.id}`
        : [];
    return { ...view, signed_result: run?.result ?? null };
  });
  app.get<{ Params: { requestId: string } }>(
    '/v1/agent-requests/:requestId/metrics',
    async (request) =>
      runtimeMetrics(
        sql,
        await owned(
          await authenticateDashboard(request.headers.authorization, 'qualification.manage'),
          request.params.requestId,
        ),
      ),
  );
  app.post<{ Params: { requestId: string } }>(
    '/v1/agent-requests/:requestId/refresh',
    async (request, reply) => {
      const row = await owned(
        await authenticateDashboard(request.headers.authorization, 'qualification.manage'),
        request.params.requestId,
      );
      const key = idempotencySchema.parse(request.headers['idempotency-key']);
      const replayKey = 'refresh-digest:' + sha256(row.id + ':' + key);
      const { checks } = refreshSchema.parse(request.body);
      if (checks.some((name) => !row.input.checks.includes(name)))
        throw new ApiError(
          400,
          'scope_expansion',
          'Refresh checks must be within the original request',
        );
      const hash = sha256(JSON.stringify([...checks].sort()));
      const runId = await sql.begin(async (tx) => {
        const [locked] = await tx<
          RequestRow[]
        >`SELECT * FROM agent_requests WHERE id = ${row.id} AND input IS NOT NULL FOR UPDATE`;
        if (!locked) throw new ApiError(404, 'not_found', 'Request not found');
        // Retry a pre-upgrade run without storing the original header on new runs.
        const [prior, duplicate] = await tx<
          { id: string; input_hash: string }[]
        >`SELECT id, input_hash FROM check_runs WHERE request_id = ${row.id}
            AND idempotency_key IN (${replayKey}, ${'refresh:' + key})`;
        if (prior) {
          if (duplicate || prior.input_hash !== hash)
            throw new ApiError(
              409,
              'idempotency_conflict',
              'Idempotency-Key was used with different checks',
            );
          return prior.id;
        }
        if (!locked.latest_run_id)
          throw new ApiError(409, 'participant_required', 'Participant setup must finish first');
        if (locked.deadline <= new Date())
          throw new ApiError(410, 'expired', 'Request deadline has passed');
        const [active] =
          await tx`SELECT id FROM check_runs WHERE request_id = ${row.id} AND state IN ('queued', 'running')`;
        if (active) throw new ApiError(409, 'run_active', 'A check run is already active');
        const id = randomUUID();
        await tx`INSERT INTO check_runs(id, request_id, checks, idempotency_key, input_hash) VALUES (${id}, ${row.id}, ${tx.json(checks)}, ${replayKey}, ${hash})`;
        await tx`UPDATE agent_requests SET latest_run_id = ${id}, state = 'provisioning' WHERE id = ${row.id}`;
        return id;
      });
      return reply.code(202).send({ request_id: row.id, run_id: runId });
    },
  );
  app.get<{ Params: { setupToken: string } }>('/participant/:setupToken', async (request) => {
    const row = await participant(request.params.setupToken, 'view');
    const observations = await sql<
      { name: CheckName; outcome: CheckOutcome }[]
    >`SELECT name, outcome FROM participant_checks WHERE request_id = ${row.id}`;
    return {
      request_id: row.id,
      reference: row.input.reference,
      state: row.state,
      action: row.input.action,
      checks: row.input.checks,
      resource_scope: row.input.resource_scope,
      deadline: row.deadline.toISOString(),
      consent_statement: consentStatement(row),
      revocation_statement: revocationStatement(row, publicUrl.origin),
      remaining: participantNames.filter(
        (name) =>
          row.input.checks.includes(name) &&
          !(name === 'agent_control' && row.input.action === 'provision') &&
          !observations.some(
            (item) =>
              item.name === name &&
              item.outcome.result === 'verified' &&
              (!item.outcome.expires_at || Date.parse(item.outcome.expires_at) > Date.now()),
          ),
      ),
    };
  });
  app.get<{ Params: { setupToken: string } }>(
    '/participant/:setupToken/revoke',
    async (request) => {
      const row = await participant(request.params.setupToken, 'withdraw');
      return { revocation_statement: revocationStatement(row, publicUrl.origin) };
    },
  );
  app.post<{ Params: { setupToken: string } }>(
    '/participant/:setupToken/revoke',
    async (request) => {
      const row = await participant(request.params.setupToken, 'withdraw');
      const { statement, signature } = consentSchema.omit({ operator: true }).parse(request.body);
      if (statement !== revocationStatement(row, publicUrl.origin))
        throw new ApiError(400, 'statement_mismatch', 'Sign the exact withdrawal statement');
      const signer = await verifyConsentSignature({ statement, signature });
      if (!signer)
        throw new ApiError(403, 'operator_required', 'Withdrawal requires the consenting operator');
      await sql.begin(async (tx) => {
        await tx`SELECT id FROM agent_requests WHERE id=${row.id} FOR UPDATE`;
        const [record] = await tx<
          { revoked_at: Date | null }[]
        >`SELECT revoked_at FROM consent_records
        WHERE request_id=${row.id} AND organization_id=${row.organization_id} AND lower(operator)=${signer.toLowerCase()} FOR UPDATE`;
        if (!record)
          throw new ApiError(
            403,
            'operator_required',
            'Withdrawal requires the consenting operator',
          );
        if (record.revoked_at) return;
        const now = new Date();
        const outcome = {
          result: 'failed',
          method: 'eip191_consent_withdrawal',
          observed_at: now.toISOString(),
          detail: { reason: 'consent_revoked' },
        };
        await tx`UPDATE consent_records SET revoked_at=${now} WHERE request_id=${row.id}`;
        await tx`UPDATE participant_checks SET outcome=${tx.json(outcome)} WHERE request_id=${row.id} AND name='operator_consent'`;
        await tx`UPDATE check_runs SET state='failed',lease_token=NULL,lease_until=NULL,completed_at=${now}
        WHERE request_id=${row.id} AND state IN ('queued','running')`;
        await tx`UPDATE outbox SET state='dead',lease_token=NULL,lease_until=NULL WHERE request_id=${row.id} AND state IN ('pending','delivering')`;
        // Retain historical envelopes internally. They must no longer be returned as the current result.
        await tx`UPDATE agent_requests SET state='action_required',latest_run_id=NULL WHERE id=${row.id}`;
      });
      return { revoked: true };
    },
  );
  type ApprovalParams = { setupToken: string; purpose: string };
  const getPlan = async (params: ApprovalParams) => {
    const purpose = z.enum(['publication', 'account_policy']).parse(params.purpose);
    const row = await participant(params.setupToken);
    return loadChainPlan(
      sql,
      row,
      { ...options.chainConfig, PUBLIC_API_URL: publicUrl.origin },
      purpose,
    );
  };
  app.post<{ Params: ApprovalParams }>(
    '/participant/:setupToken/approvals/:purpose/preview',
    async (request) => {
      z.object({})
        .strict()
        .parse(request.body ?? {});
      const { purpose, preview, scope } = await getPlan(request.params);
      const challenge = await issueApproval(sql, scope);
      const data = approvalTypedData(challenge);
      let accepted = false;
      try {
        await requireApproval(sql, scope);
        accepted = true;
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'approval_unavailable') throw error;
      }
      return {
        purpose,
        preview,
        accepted,
        typed_data: {
          ...data,
          types: {
            ...data.types,
            EIP712Domain: [
              { name: 'name', type: 'string' },
              { name: 'version', type: 'string' },
              { name: 'chainId', type: 'uint256' },
            ],
          },
          message: {
            ...data.message,
            issuedAt: data.message.issuedAt.toString(),
            expiresAt: data.message.expiresAt.toString(),
          },
        },
      };
    },
  );
  app.post<{ Params: ApprovalParams }>(
    '/participant/:setupToken/approvals/:purpose/accept',
    async (request) => {
      const { signature } = z
        .object({ signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/) })
        .strict()
        .parse(request.body);
      const plan = await getPlan(request.params);
      await acceptApproval(sql, plan.scope, signature);
      return { accepted: true };
    },
  );
  app.post<{ Params: { setupToken: string } }>(
    '/participant/:setupToken/consent',
    async (request) => {
      const row = await participant(request.params.setupToken);
      const body = consentSchema.parse(request.body);
      if (body.statement !== consentStatement(row))
        throw new ApiError(400, 'consent_mismatch', 'Sign the exact current request statement');
      if (!adapters.verifyConsent)
        throw new ApiError(
          503,
          'adapter_unavailable',
          'Operator consent verification is not configured',
        );
      const outcome = validateOutcome(
        'operator_consent',
        await bounded((signal) =>
          adapters.verifyConsent!({ ...context(row, 'consent', signal), ...body }),
        ),
      );
      await saveParticipant(row, 'operator_consent', outcome);
      await maybeStart(row);
      return { check: outcome };
    },
  );
  app.post<{ Params: { setupToken: string } }>(
    '/participant/:setupToken/github-installed',
    async (request) => {
      const row = await participant(request.params.setupToken);
      if (!row.input.checks.includes('github_access'))
        throw new ApiError(400, 'not_requested', 'GitHub verification was not requested');
      const body = z
        .object({
          installation_id: z.number().int().positive().safe(),
          state: z.string().min(16).max(1024),
        })
        .strict()
        .parse(request.body);
      if (!adapters.githubInstalled)
        throw new ApiError(
          503,
          'adapter_unavailable',
          'GitHub installation verification is not configured',
        );
      const outcome = validateOutcome(
        'github_access',
        await bounded((signal) =>
          adapters.githubInstalled!({
            ...context(row, 'github', signal),
            installationId: body.installation_id,
            state: body.state,
          }),
        ),
      );
      await saveParticipant(row, 'github_access', outcome);
      await maybeStart(row);
      return { check: outcome };
    },
  );
  for (const kind of ['wallet', 'agent'] as const) {
    app.post<{ Params: { setupToken: string } }>(
      `/participant/:setupToken/${kind}-challenge`,
      async (request) => {
        const row = await participant(request.params.setupToken);
        const name = kind === 'wallet' ? 'agent_wallet_control' : 'agent_control';
        if (!row.input.checks.includes(name))
          throw new ApiError(400, 'not_requested', 'This check was not requested');
        const body =
          kind === 'wallet'
            ? z
                .object({ address: addressSchema, role: walletRoleSchema })
                .strict()
                .parse(request.body)
            : z.object({}).strict().parse(request.body);
        const existing = row.input.existing_agent;
        if (kind === 'agent' && (!existing?.endpoint || !existing.signing_key))
          throw new ApiError(409, 'agent_required', 'A connected agent is required');
        const wallet = body as {
          address: string;
          role: 'agent_wallet' | 'operator_wallet' | 'payment_address';
        };
        const challenge = createChallenge({
          id: randomUUID(),
          request_id: row.id,
          kind,
          subject: kind === 'wallet' ? wallet.address : existing!.signing_key!,
          role: kind === 'wallet' ? wallet.role : 'agent_signing',
          audience: publicUrl.origin,
          ...(kind === 'agent' ? { endpoint: existing!.endpoint! } : {}),
        });
        await sql.begin(async (tx) => {
          const [locked] = await tx<
            RequestRow[]
          >`SELECT * FROM agent_requests WHERE id = ${row.id} FOR UPDATE`;
          if (!locked || locked.latest_run_id || locked.setup_expires_at <= new Date())
            throw new ApiError(409, 'request_locked', 'Participant actions are closed');
          await tx`UPDATE challenges SET consumed_at = now() WHERE request_id = ${row.id} AND kind = ${kind} AND consumed_at IS NULL`;
          await tx`INSERT INTO challenges(id, request_id, kind, data, expires_at) VALUES (${challenge.id}, ${row.id}, ${kind}, ${tx.json(jsonValue(challenge))}, ${new Date(challenge.expires_at)})`;
          await tx`INSERT INTO steps(request_id, name, data) VALUES (${row.id}, ${`challenge:${kind}`}, ${tx.json({ challenge_id: challenge.id })}) ON CONFLICT(request_id, name) DO UPDATE SET data = EXCLUDED.data`;
        });
        return {
          challenge_id: challenge.id,
          message: challenge.message,
          expires_at: challenge.expires_at,
        };
      },
    );
    app.post<{ Params: { setupToken: string } }>(
      `/participant/:setupToken/${kind}-verify`,
      async (request) => {
        const row = await participant(request.params.setupToken);
        const body = verifySchema.parse(request.body);
        // Consume atomically before verification: a nonce grants one attempt, including a bad signature.
        const challenge = await sql.begin(async (tx) => {
          const [locked] = await tx<
            RequestRow[]
          >`SELECT * FROM agent_requests WHERE id = ${row.id} FOR UPDATE`;
          if (!locked || locked.latest_run_id || locked.setup_expires_at <= new Date())
            throw new ApiError(409, 'request_locked', 'Participant actions are closed');
          const [found] = await tx<
            { data: Challenge }[]
          >`UPDATE challenges SET consumed_at = now() WHERE id = ${body.challenge_id} AND request_id = ${row.id} AND kind = ${kind} AND consumed_at IS NULL AND expires_at > now() RETURNING data`;
          if (!found)
            throw new ApiError(
              409,
              'challenge_used_or_expired',
              'Challenge is used, expired or belongs to another request',
            );
          return found.data;
        });
        let outcome = await verifyChallenge(challenge, body.signature);
        if (kind === 'agent' && outcome.result === 'verified') {
          if (!adapters.verifyAgentEndpoint)
            outcome = unavailable('agent_endpoint_verifier_not_configured');
          else {
            try {
              if (
                !(await bounded((signal) =>
                  adapters.verifyAgentEndpoint!({
                    ...context(row, `agent:${challenge.id}`, signal),
                    endpoint: challenge.endpoint!,
                    challengeId: challenge.id,
                    signature: body.signature,
                  }),
                ))
              )
                outcome = { ...outcome, result: 'failed' };
            } catch {
              outcome = unavailable('agent_endpoint_unavailable');
            }
          }
        }
        // The challenge expires quickly; a successful control observation has its own short validity.
        if (outcome.result === 'verified')
          outcome.expires_at = new Date(Date.now() + 3600_000).toISOString();
        await saveParticipant(
          row,
          kind === 'agent'
            ? 'agent_control'
            : challenge.role === 'agent_wallet'
              ? 'agent_wallet_control'
              : null,
          outcome,
          challenge,
        );
        await maybeStart(row);
        return { check: outcome };
      },
    );
  }
}
