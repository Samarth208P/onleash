import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { TransactionSql } from 'postgres';
import { z } from 'zod';
import { plan } from './plan.js';
import { verifyGithubInstallation } from './github-verification.js';
import { isGithubWebOrigin } from './github-origin.js';
import { jsonValue, sha256, type Database } from './database.js';
import { ApiError } from './errors.js';
import { permits, type WorkspaceRole } from './workspace-policy.js';

const path = '/v1/platform/organizations/:id/github';
type Route = { Params: { id: string } };
const flowState = z.string().regex(/^[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/);
const stale = () =>
  new ApiError(409, 'conflict', 'GitHub setup expired or changed. Start again from the workspace.');
const denied = () =>
  new ApiError(403, 'denied', 'GitHub installation or repository access could not be verified.');
const reviewBody = z.object({ review: z.string().uuid() }).strict();
export const installationSelection = reviewBody.extend({
  repository_id: z.number().int().positive().safe(),
  issues: z.boolean(),
  comments: z.boolean(),
});
type Inventory = Awaited<ReturnType<typeof verifyGithubInstallation>>;

function installationOAuth() {
  const {
    ONLEASH_GITHUB_CLIENT_ID: clientId,
    ONLEASH_GITHUB_CLIENT_SECRET: clientSecret,
    ONLEASH_GITHUB_WEB_ORIGIN: origin,
  } = process.env;
  if (!clientId && !clientSecret && !origin) return;
  if (!clientId || !clientSecret || !origin || !isGithubWebOrigin(origin)) return null;
  return { clientId, clientSecret, redirectUri: origin + '/platform/github/verify' };
}

function oauthConfiguration() {
  const oauth = installationOAuth();
  if (oauth === null)
    throw new ApiError(503, 'unavailable', 'GitHub installation verification is unavailable.');
  return oauth;
}

// Tie the PKCE verifier to a fresh random nonce without persisting the verifier.
function verifier(state: string, secret: string) {
  return createHmac('sha256', secret)
    .update('onleash-installation:' + state)
    .digest('base64url');
}

async function readReview(tx: TransactionSql, org: string, actor: string, review: string) {
  const { id, slug } = await authorize(tx, org, actor);
  const oauth = oauthConfiguration();
  if (!oauth) throw stale();
  const [row] = await tx<
    { verified: Inventory; installation_id: string; app_id: string; name: string }[]
  >`
 SELECT s.verified,s.installation_id,s.app_id,o.name
 FROM platform_github_setup s JOIN organizations o ON s.organization_id=o.id
 WHERE s.review_id=${review} AND s.organization_id=${org} AND s.actor=${actor}
 AND s.app_id=${id} AND s.app_slug=${slug} AND s.expires_at>clock_timestamp()
 AND s.oauth_client=${oauth.clientId} AND s.redirect_uri=${oauth.redirectUri} FOR UPDATE OF s`;
  if (!row) throw stale();
  return row;
}

const callback = z
  .object({
    state: flowState,
    installation_id: z.number().int().positive().safe(),
  })
  .strict();

function configuration() {
  const { ONLEASH_GITHUB_APP_SLUG: slug, ONLEASH_GITHUB_APP_ID: id } = process.env;
  if (
    slug &&
    /^[a-zA-Z0-9][a-zA-Z0-9-]{0,99}$/.test(slug) &&
    id &&
    /^[1-9]\d*$/.test(id) &&
    Number.isSafeInteger(Number(id))
  )
    return { slug, id };
}
export function githubSetupEnabled() {
  // A standalone installation can stop at pending verification. Once any
  // OAuth setting is present, the callback requires the full configuration.
  return !!configuration() && installationOAuth() !== null;
}

async function authorize(tx: TransactionSql, org: string, actor: string) {
  const [membership] = await tx<{ role: WorkspaceRole }[]>`
    SELECT m.role FROM platform_memberships m JOIN organizations o ON o.id=m.organization_id
    WHERE m.organization_id=${org} AND m.subject=${actor} AND NOT o.disabled FOR SHARE OF o,m`;
  if (!membership || !permits(membership.role, 'installation.manage'))
    throw new ApiError(403, 'denied', 'GitHub setup requires an active workspace owner or admin.');
  const cfg = configuration();
  if (!cfg) throw new ApiError(503, 'unavailable', 'GitHub installation setup is disabled.');
  return cfg;
}

export function registerGithubSetup(
  app: FastifyInstance,
  sql: Database,
  authenticate: (header?: string) => Promise<string>,
) {
  app.post<Route>(path + '/setup', async (request, reply) => {
    const actor = await authenticate(request.headers.authorization);
    const org = z.string().uuid().parse(request.params.id).toLowerCase();
    z.object({}).strict().parse(request.body);
    reply.header('Cache-Control', 'no-store');
    return sql.begin(async (tx) => {
      const { slug, id } = await authorize(tx, org, actor);
      oauthConfiguration();
      const state = org + '.' + randomBytes(32).toString('base64url');
      const [row] = await tx<{ expires_at: Date }[]>`
        INSERT INTO platform_github_setup(state_hash,organization_id,actor,app_id,app_slug,expires_at)
        VALUES (${sha256(state)},${org},${actor},${id},${slug},clock_timestamp()+interval '10 minutes')
        RETURNING expires_at`;
      return {
        url: `https://github.com/apps/${slug}/installations/new?state=${state}`,
        expires_at: row!.expires_at,
      };
    });
  });
  app.post<Route>(path + '/callback', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const actor = await authenticate(request.headers.authorization);
    const org = z.string().uuid().parse(request.params.id).toLowerCase();
    const { state, installation_id } = callback.parse(request.body);
    return sql.begin(async (tx) => {
      const { slug, id } = await authorize(tx, org, actor);
      const oauth = oauthConfiguration();
      const nonce = org + '.' + randomBytes(32).toString('base64url');
      // A callback proves state continuity only. It must never activate a binding.
      const consumed = await tx`
        UPDATE platform_github_setup SET consumed_at=clock_timestamp(), installation_id=${installation_id},
        oauth_hash=${oauth ? sha256(nonce) : null}, oauth_client=${oauth?.clientId ?? null},redirect_uri=${oauth?.redirectUri ?? null}
        WHERE state_hash=${sha256(state)} AND organization_id=${org} AND actor=${actor}
          AND app_id=${id} AND app_slug=${slug} AND consumed_at IS NULL AND expires_at>clock_timestamp()
        RETURNING consumed_at`;
      if (!consumed.length)
        throw new ApiError(
          409,
          'conflict',
          'GitHub setup is no longer valid. Start again from the workspace.',
        );
      if (!oauth) return { status: 'pending_verification' };
      const params = new URLSearchParams({
        client_id: oauth.clientId,
        redirect_uri: oauth.redirectUri,
        state: nonce,
        code_challenge: createHash('sha256')
          .update(verifier(nonce, oauth.clientSecret))
          .digest('base64url'),
        code_challenge_method: 'S256',
      });
      return { status: 'authorize', url: 'https://github.com/login/oauth/authorize?' + params };
    });
  });

  app.post<Route>(path + '/verify', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const actor = await authenticate(request.headers.authorization);
    const org = z.string().uuid().parse(request.params.id).toLowerCase();
    const { state, code } = z
      .object({ state: flowState, code: z.string().min(1).max(512) })
      .strict()
      .parse(request.body);
    const oauth = oauthConfiguration();
    if (!oauth) throw stale();
    const hash = sha256(state);
    // Commit the one-use claim before outbound I/O, and never hold a database lock while waiting on GitHub.
    const cfg = await sql.begin(async (tx) => {
      const { slug, id } = await authorize(tx, org, actor);
      const [row] = await tx`UPDATE platform_github_setup SET proof_started_at=clock_timestamp()
        WHERE oauth_hash=${hash} AND proof_started_at IS NULL AND actor=${actor} AND organization_id=${org}
        AND app_id=${id} AND app_slug=${slug} AND expires_at>clock_timestamp()
        AND oauth_client=${oauth.clientId} AND redirect_uri=${oauth.redirectUri} RETURNING installation_id`;
      if (!row) throw stale();
      return { appId: Number(id), installationId: Number(row.installation_id), slug };
    });
    const inventory = await verifyGithubInstallation({
      ...oauth,
      appId: cfg.appId,
      installationId: cfg.installationId,
      code,
      codeVerifier: verifier(state, oauth.clientSecret),
    }).catch(() => {
      throw denied();
    });
    return sql.begin(async (tx) => {
      const { slug, id } = await authorize(tx, org, actor);
      if (slug !== cfg.slug || Number(id) !== cfg.appId) throw stale();
      const [row] =
        await tx`UPDATE platform_github_setup SET verified=${tx.json(jsonValue(inventory))},review_id=gen_random_uuid()
        WHERE oauth_hash=${hash} AND actor=${actor} AND organization_id=${org} AND expires_at>clock_timestamp()
        RETURNING review_id`;
      if (!row) throw stale();
      return { review: row.review_id };
    });
  });

  app.post<Route>(path + '/review', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const actor = await authenticate(request.headers.authorization);
    const org = z.string().uuid().parse(request.params.id).toLowerCase();
    const { review } = reviewBody.parse(request.body);
    return sql.begin(async (tx) => {
      const { name, verified } = await readReview(tx, org, actor, review);
      const { accountLogin, accountType, repositories } = verified;
      return { workspaceName: name, accountLogin, accountType, repositories };
    });
  });

  app.post<Route>(path + '/activate', async (request) => {
    const actor = await authenticate(request.headers.authorization);
    const org = z.string().uuid().parse(request.params.id).toLowerCase();
    const { review, repository_id, issues, comments } = installationSelection.parse(request.body);
    return sql.begin(async (tx) => {
      const { verified, app_id, installation_id } = await readReview(tx, org, actor, review);
      const repo = verified.repositories.find((r) => r.id === repository_id);
      if (!repo || (issues && !repo.canReadIssues) || (comments && (!issues || !repo.canComment)))
        throw denied();
      // Assign the first available slot under a workspace lock. Never trust a
      // slot or installation selected by the browser.
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'github-slots:' + org},0))`;
      const active = await tx<{ slot: number }[]>`SELECT slot FROM platform_github_bindings
        WHERE organization_id=${org} AND revoked_at IS NULL`;
      if (active.length >= plan.installations)
        throw new ApiError(409, 'conflict', 'All GitHub installation slots are in use.');
      const used = new Set(active.map((row) => row.slot));
      let slot = 1;
      while (used.has(slot)) slot++;
      const [binding] = await tx`INSERT INTO platform_github_bindings
        (organization_id,slot,app_id,installation_id,account_id,installer_id,authorized_by,repository,repository_id,allow_issues,allow_comments)
        VALUES (${org},${slot},${app_id},${installation_id},${verified.accountId},${verified.userId},${actor},${repo.fullName},${repo.id},${issues},${comments})
        ON CONFLICT DO NOTHING RETURNING id`;
      if (!binding)
        throw new ApiError(
          409,
          'conflict',
          'This installation or repository is already connected.',
        );
      await tx`DELETE FROM platform_github_setup WHERE review_id=${review}`;
      return { status: 'connected', repository: repo.fullName };
    });
  });
}
