import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from './database.js';
import { ApiError } from './errors.js';

const id = z.number().int().positive().safe();
const repository = z.object({ id });
const envelope = z.object({
  action: z.string(),
  installation: z.object({ id, app_id: id.optional() }),
  repository: repository.optional(),
  repositories_removed: z.array(repository).optional(),
});

function affected(event: unknown, data: z.infer<typeof envelope>): number[] | null | undefined {
  if (
    event === 'installation' &&
    !data.repository &&
    !data.repositories_removed &&
    ['deleted', 'suspend', 'new_permissions_accepted'].includes(data.action)
  )
    return null;
  if (
    event === 'installation_repositories' &&
    data.action === 'removed' &&
    data.repositories_removed?.length
  )
    return data.repositories_removed.map((repo) => repo.id);
  if (
    event === 'repository' &&
    data.repository &&
    ['renamed', 'deleted', 'archived', 'transferred', 'privatized', 'publicized'].includes(
      data.action,
    )
  )
    return [data.repository.id];
  return undefined;
}

export function registerGithubWebhook(app: FastifyInstance, sql: Database) {
  // Isolate raw body parsing from all other JSON routes.
  void app.register(async (scope) => {
    scope.removeContentTypeParser('application/json');
    scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) =>
      done(null, body),
    );
    scope.post(
      '/v1/platform/github/webhook',
      { bodyLimit: 2 * 1024 * 1024 },
      async (request, reply) => {
        const { ONLEASH_GITHUB_WEBHOOK_SECRET: secret, ONLEASH_GITHUB_APP_ID: appId } = process.env;
        if (!secret || secret.length < 32 || !appId || !/^[1-9]\d*$/.test(appId))
          throw new ApiError(503, 'unavailable', 'GitHub events disabled');
        const raw = request.body;
        const signature = request.headers['x-hub-signature-256'];
        if (
          !Buffer.isBuffer(raw) ||
          typeof signature !== 'string' ||
          !/^sha256=[0-9a-f]{64}$/.test(signature) ||
          !timingSafeEqual(
            createHmac('sha256', secret).update(raw).digest(),
            Buffer.from(signature.slice(7), 'hex'),
          )
        )
          throw new ApiError(401, 'unauthorized', 'Invalid delivery');
        const event = request.headers['x-github-event'];
        if (!['installation', 'installation_repositories', 'repository'].includes(String(event)))
          return reply.code(204).send();
        let payload: unknown;
        try {
          payload = JSON.parse(raw.toString('utf8'));
        } catch {
          throw new ApiError(400, 'invalid_request', 'Invalid delivery');
        }
        const data = envelope.parse(payload);
        if (data.installation.app_id !== undefined && String(data.installation.app_id) !== appId)
          throw new ApiError(403, 'denied', 'Unexpected GitHub App');
        const repos = affected(event, data);
        if (repos !== undefined) {
          const hash = createHash('sha256').update(raw).digest('hex');
          await sql.begin(async (tx) => {
            const [fresh] =
              await tx`INSERT INTO platform_github_deliveries(payload_hash) VALUES (${hash})
            ON CONFLICT DO NOTHING RETURNING payload_hash`;
            if (!fresh) return;
            // Lock setup first, matching consent activation order. In-flight verification
            // must re-read its setup record before it can create a review.
            await tx`DELETE FROM platform_github_setup WHERE app_id=${appId} AND installation_id=${data.installation.id}`;
            await tx`UPDATE platform_github_bindings SET revoked_at=clock_timestamp()
            WHERE app_id=${appId} AND installation_id=${data.installation.id} AND revoked_at IS NULL
            ${repos === null ? tx`` : tx`AND repository_id IN ${tx(repos)}`}`;
          });
        }
        return reply.code(204).send();
      },
    );
  });
}
