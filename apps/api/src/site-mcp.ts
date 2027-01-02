import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sha256, type Database } from './database.js';
import { ensure, inputs, runOperation, uuid, type Tool } from './site-operations.js';
import type { SiteSender } from './site-handler.js';
import { ApiError } from './errors.js';

const secret = () => randomBytes(32).toString('base64url');
const descriptions: Record<Tool, string> = {
  list_work: 'List authorized website resources and claimed assignments.',
  read_resource:
    'Read a permitted resource. Use a fresh UUID operation and the assigned task ID when applicable.',
  submit_proposal:
    'Submit a suggested change against a previously read source version for human review.',
  revise_proposal: 'Revise a proposal after a human requests changes.',
  proposal_status: 'Read the decision and feedback on your own proposal.',
};
const authorization = z.object({
  response_type: z.literal('code'),
  client_id: z.string().min(1),
  redirect_uri: z.string().url(),
  resource: z.string(),
  state: z.string().min(1).max(512),
  code_challenge: z.string().regex(/^[\w-]{43}$/),
  code_challenge_method: z.literal('S256'),
  scope: z.literal('website').optional(),
});
export function registerSiteMcp(
  app: FastifyInstance,
  sql: Database,
  issuer: string,
  owner: (header?: string) => Promise<string>,
  send: SiteSender,
) {
  const resource = issuer + '/mcp';
  function validate(raw: unknown) {
    const q = authorization.parse(raw);
    const callback = new URL(q.redirect_uri);
    ensure(
      !callback.username &&
        !callback.password &&
        !callback.hash &&
        (callback.protocol === 'https:' ||
          (callback.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(callback.hostname))),
      'Use an HTTPS or loopback callback.',
    );
    const clients = z
      .record(z.string(), z.array(z.string()))
      .parse(JSON.parse(process.env.ONLEASH_MCP_CLIENTS ?? '{}'));
    ensure(
      q.resource === resource &&
        Object.hasOwn(clients, q.client_id) &&
        clients[q.client_id]?.includes(q.redirect_uri),
      'This MCP client or redirect is not registered.',
    );
    return q;
  }
  app.get('/.well-known/oauth-protected-resource/mcp', async () => ({
    resource,
    authorization_servers: [issuer],
    scopes_supported: ['website'],
  }));
  app.get('/.well-known/oauth-authorization-server', async () => ({
    issuer,
    authorization_endpoint: issuer + '/oauth/authorize',
    token_endpoint: issuer + '/oauth/token',
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['website'],
  }));
  app.get('/oauth/authorize', async (req, reply) => {
    const q = validate(req.query);
    const web = z.string().url().parse(process.env.LEASH_WEB_URL);
    const to = new URL('/platform/work', web);
    to.search = new URLSearchParams({ ...q, scope: 'website' }).toString();
    return reply.redirect(to.href);
  });
  app.post('/v1/platform/websites/consent', async (req) => {
    const who = await owner(req.headers.authorization);
    const { query, connection, task } = z
      .object({ query: authorization, connection: uuid, task: uuid.optional() })
      .parse(req.body);
    const q = validate(query),
      code = secret();
    const rows =
      await sql`INSERT INTO site_oauth(code_hash,client_id,redirect_uri,challenge,connection,expires_at,task)
 SELECT ${sha256(code)},${q.client_id},${q.redirect_uri},${q.code_challenge},c.id,now()+interval '90 seconds',${task ?? null}
 FROM platform_connections c JOIN platform_agents a ON a.id=c.agent_id JOIN websites w ON w.id=c.event_id
 WHERE c.id=${connection} AND a.owner=${who} AND w.phase IN ('test','live') AND c.revoked_at IS NULL AND c.expires_at>now()
 AND (CASE WHEN ${!!task} THEN EXISTS(SELECT 1 FROM site_tasks t JOIN site_briefs b ON b.id=t.brief WHERE t.id=${task ?? null} AND t.connection=c.id AND NOT b.closed AND b.deadline>now())
 ELSE w.phase='test' OR EXISTS(SELECT 1 FROM site_personal_connections WHERE connection=c.id) END) RETURNING connection`;
    ensure(rows.length);
    const to = new URL(q.redirect_uri);
    to.searchParams.set('code', code);
    to.searchParams.set('state', q.state);
    to.searchParams.set('iss', issuer);
    return { redirect: to.href };
  });
  app.register(async (scope) => {
    scope.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string' },
      (_req, text, done) => done(null, Object.fromEntries(new URLSearchParams(String(text)))),
    );
    scope.post('/oauth/token', async (req, reply) => {
      const parsed = z
        .object({
          grant_type: z.literal('authorization_code'),
          client_id: z.string(),
          code: z.string(),
          redirect_uri: z.string(),
          resource: z.literal(resource),
          code_verifier: z.string().regex(/^[\w.~-]{43,128}$/),
        })
        .safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
      const q = parsed.data,
        token = secret();
      const rows =
        await sql`UPDATE site_oauth SET token_hash=${sha256(token)},expires_at=clock_timestamp()+interval '1 hour' WHERE code_hash=${sha256(q.code)} AND challenge=${createHash('sha256').update(q.code_verifier).digest('base64url')} AND client_id=${q.client_id} AND redirect_uri=${q.redirect_uri} AND token_hash IS NULL AND expires_at>clock_timestamp() RETURNING connection`;
      if (!rows.length) return reply.code(400).send({ error: 'invalid_grant' });
      return { access_token: token, token_type: 'Bearer', expires_in: 3600, scope: 'website' };
    });
  });
  app.get('/mcp', async (_, reply) => reply.code(405).header('allow', 'POST').send());
  app.post('/mcp', async (req, reply) => {
    if (req.headers.origin)
      ensure([issuer, process.env.LEASH_WEB_URL].includes(req.headers.origin));
    const token = req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
    if (
      !token ||
      !(await sql`SELECT 1 FROM site_oauth WHERE token_hash=${sha256(token)} AND expires_at>now()`)
        .length
    )
      return reply
        .header(
          'www-authenticate',
          'Bearer resource_metadata="' + issuer + '/.well-known/oauth-protected-resource/mcp"',
        )
        .code(401)
        .send();
    const { method, id, params } = z
      .object({
        jsonrpc: z.literal('2.0'),
        method: z.string(),
        id: z.union([z.string(), z.number()]).optional(),
        params: z.record(z.string(), z.unknown()).default({}),
      })
      .parse(req.body);
    if (id === undefined) return reply.code(202).send();
    const rpc = { jsonrpc: '2.0', id };
    if (method === 'initialize')
      return {
        ...rpc,
        result: {
          protocolVersion: '2025-11-25',
          capabilities: { tools: {} },
          serverInfo: { name: 'onleash-websites', version: '1.0.0' },
        },
      };
    if (method === 'ping') return { ...rpc, result: {} };
    if (method === 'tools/list')
      return {
        ...rpc,
        result: {
          tools: (Object.keys(inputs) as Tool[]).map((name) => ({
            name,
            description: descriptions[name],
            inputSchema: z.toJSONSchema(inputs[name], { io: 'input' }),
          })),
        },
      };
    if (method !== 'tools/call')
      return { ...rpc, error: { code: -32601, message: 'Unknown method' } };
    try {
      const tool = z.string().parse(params.name) as Tool;
      const value = await runOperation(sql, token, true, tool, params.arguments ?? {}, send);
      return { ...rpc, result: { content: [{ type: 'text', text: JSON.stringify(value) }] } };
    } catch (e) {
      if (!(e instanceof ApiError || e instanceof z.ZodError)) throw e;
      return {
        ...rpc,
        result: {
          isError: true,
          content: [
            { type: 'text', text: e instanceof ApiError ? e.message : 'Invalid tool arguments' },
          ],
        },
      };
    }
  });
}
