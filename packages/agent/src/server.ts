import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  agentEndpoint,
  InsufficientReadme,
  attest,
  jobSchema,
  jobToken,
  publicKey,
  research,
  type Job,
  type Summary,
} from './index.js';

const requestSchema = z
  .object({
    jsonrpc: z.literal('2.0'),
    id: z.string().uuid(),
    method: z.literal('message/send'),
    params: z
      .object({
        message: z
          .object({
            kind: z.literal('message'),
            role: z.literal('user'),
            messageId: z.string().uuid(),
            parts: z.tuple([
              z
                .object({
                  kind: z.literal('data'),
                  data: jobSchema,
                })
                .strict(),
            ]),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();
async function body(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const chunk of req) {
    const b = Buffer.from(chunk);
    n += b.length;
    if (n > 8192) throw Error('Request too large');
    chunks.push(b);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
export interface RuntimeOptions {
  origin: string;
  secret: string;
  seed: string;
  run?: (repo: string, commit: string, signal: AbortSignal) => Promise<Summary>;
}

export interface RuntimeRequest {
  path: string;
  method: string;
  authorization: string;
  readBody: () => Promise<unknown>;
  signal: AbortSignal;
}

/** One bounded protocol implementation, independent of the Node or hosted HTTP transport. */
export function createRuntimeService(options: RuntimeOptions) {
  if (options.secret.length < 32 || options.seed.length < 32 || options.seed === options.secret)
    throw Error('Independent runtime secrets of at least 32 characters required');
  // Validate startup configuration before serving requests. Invalid origins must not crash a listener.
  agentEndpoint(options.origin, '00000000-0000-4000-8000-000000000000');
  let active = 0;
  const used = new Map<string, number>();
  return async (req: RuntimeRequest) => {
    const reply = (status: number, data: unknown) => ({ status, data });
    if (req.path === '/runtime/health') {
      if (req.method !== 'GET') return reply(405, { error: 'Unsupported method' });
      return reply(200, { status: 'ready', service: 'managed-research-runtime' });
    }
    const path = /^\/agents\/([\da-f-]{36})(\/\.well-known\/agent-card\.json)?$/i.exec(req.path);
    if (!path || !z.string().uuid().safeParse(path[1]).success)
      return reply(404, { error: 'Unknown agent' });
    const requestId = path[1]!,
      url = agentEndpoint(options.origin, requestId);
    if (req.method === 'GET' && path[2])
      return reply(200, {
        name: 'onleash repository researcher',
        description: 'Reads one public repository README at a pinned commit.',
        url,
        protocolVersion: '0.3.0',
        version: '1.0',
        preferredTransport: 'JSONRPC',
        capabilities: {},
        defaultInputModes: ['application/json'],
        defaultOutputModes: ['application/json'],
        skills: [
          {
            id: 'repo-summary-v1',
            name: 'Repository summary',
            description:
              'Extracts the first heading and introductory prose from the approved README.',
            tags: ['github'],
          },
        ],
        securitySchemes: { job: { type: 'http', scheme: 'bearer' } },
        security: [{ job: [] }],
        leash_signing_key: publicKey(options.seed, requestId),
      });
    if (req.method !== 'POST' || path[2]) return reply(405, { error: 'Unsupported method' });
    if (active >= 8) return reply(429, { error: 'Runtime busy' });
    active++;
    try {
      req.signal.throwIfAborted();
      const rpc = requestSchema.safeParse(await req.readBody());
      req.signal.throwIfAborted();
      if (!rpc.success)
        return reply(400, {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32602, message: 'Invalid job' },
        });
      const job: Job = rpc.data.params.message.parts[0].data;
      const token = Buffer.from(req.authorization),
        expected = Buffer.from('Bearer ' + jobToken(job, options.secret));
      if (
        job.request_id !== requestId ||
        job.expires_at <= Date.now() ||
        job.expires_at > Date.now() + 60000 ||
        token.length !== expected.length ||
        !timingSafeEqual(token, expected)
      )
        return reply(403, { error: 'Invalid or expired job authorization' });
      for (const [nonce, expiry] of used) if (expiry <= Date.now()) used.delete(nonce);
      if (used.has(job.nonce)) return reply(409, { error: 'Job was already accepted' });
      if (used.size >= 2048) return reply(429, { error: 'Runtime busy' });
      used.set(job.nonce, job.expires_at);
      const summary =
        job.operation === 'probe'
          ? null
          : await (options.run ?? research)(
              job.repo,
              job.commit!,
              AbortSignal.any([req.signal, AbortSignal.timeout(8000)]),
            );
      return reply(200, {
        jsonrpc: '2.0',
        id: rpc.data.id,
        result: {
          kind: 'message',
          role: 'agent',
          messageId: rpc.data.id,
          parts: [{ kind: 'data', data: attest(options.seed, job, summary) }],
        },
      });
    } catch (error) {
      if (error instanceof InsufficientReadme)
        return reply(422, { error: 'README did not satisfy repo-summary-v1' });
      return reply(503, { error: 'Job could not complete within runtime limits' });
    } finally {
      active--;
    }
  };
}

export function createRuntimeHandler(options: RuntimeOptions) {
  const service = createRuntimeService(options);
  return async (req: IncomingMessage, res: ServerResponse) => {
    const controller = new AbortController();
    const disconnected = () => {
      if (!res.writableEnded) controller.abort();
    };
    req.once('aborted', disconnected);
    res.once('close', disconnected);
    try {
      const result = await service({
        path: req.url ?? '',
        method: req.method ?? '',
        authorization: req.headers.authorization ?? '',
        readBody: () => body(req),
        signal: controller.signal,
      });
      res.writeHead(result.status, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      });
      res.end(JSON.stringify(result.data));
    } finally {
      req.removeListener('aborted', disconnected);
      res.removeListener('close', disconnected);
    }
  };
}

export function createRuntime(options: RuntimeOptions) {
  const server = createServer(createRuntimeHandler(options));
  server.requestTimeout = 10000;
  server.headersTimeout = 8000;
  server.setTimeout(10000, (s) => s.destroy());
  return server;
}
