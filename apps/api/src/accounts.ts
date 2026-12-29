import { limitAuthAccount, limitAuthSource } from './auth-limits.js';
import { deleteAccount } from './delete-account.js';
import { admit } from './capacity.js';
import { disabledMethods, lockSessionAccount, recoverAccount, recoveryInput } from './recovery.js';
import { deviceLabel } from './device.js';
import { pageOrder, pageOf } from './paging.js';
import { registerPasskeys } from './passkeys.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { TransactionSql } from 'postgres';
import { z } from 'zod';
import { rateLimit, sha256, type Database } from './database.js';
import { ApiError } from './errors.js';

export type GithubLogin = {
  clientId: string;
  clientSecret: string;
  webOrigin?: string | undefined;
};
const secret = () => randomBytes(32).toString('base64url');
const challenge = (s: string) => createHash('sha256').update(s).digest('base64url');
const invalid = () =>
  new ApiError(403, 'denied', 'Sign-in expired or was not verified. Please try again.');
const conflict = () =>
  new ApiError(
    409,
    'conflict',
    'This sign-in method is already linked. Accounts cannot be merged.',
  );
export const bearer = (header?: string) => {
  if (!header || !/^Bearer [A-Za-z0-9_-]{43}$/.test(header))
    throw new ApiError(401, 'unauthorized', 'Sign in to your owner account');
  return header.slice(7);
};

export async function freshAccount(tx: TransactionSql, hash: string) {
  const [account] = await tx<
    { id: string; subject: string }[]
  >`SELECT a.id,a.subject FROM platform_sessions s JOIN platform_accounts a ON a.subject=s.owner
  WHERE s.token_hash=${hash} AND s.role='owner' AND s.expires_at>clock_timestamp() AND s.created_at<=clock_timestamp() AND s.created_at>clock_timestamp()-interval '5 minutes' FOR UPDATE OF s`;
  if (!account)
    throw new ApiError(
      403,
      'denied',
      'Sign out and sign in again. This change requires a sign-in within five minutes.',
    );
  return account;
}

export async function authenticateIdentity(
  tx: TransactionSql,
  provider: 'wallet' | 'github',
  providerId: string,
  challengeId: string,
  linkHash?: string,
  agent?: string,
) {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${provider + ':' + providerId},0))`;
  const marker = 'deleted:' + sha256(provider + ':' + providerId);
  const [existing] = await tx<
    { id: string; subject: string }[]
  >`SELECT a.id,a.subject FROM platform_accounts a JOIN platform_identities i ON a.id=i.account_id WHERE i.provider=${provider} AND i.provider_id IN (${providerId},${marker})`;
  // Compare at database precision, even after another fresh login has succeeded.
  const [review] = await tx`SELECT EXISTS (
    SELECT FROM platform_challenges WHERE id=${challengeId} AND issued_at>r.reviewed_at
  ) AS fresh FROM platform_registration_reviews r
    WHERE provider=${provider} AND marker=${marker} ORDER BY reviewed_at DESC LIMIT 1`;
  if (review && (!review.fresh || (linkHash && !existing))) throw invalid();
  let account = existing;
  if (linkHash) {
    await lockSessionAccount(tx, linkHash);
    account = await freshAccount(tx, linkHash);
    if (existing && existing.id !== account.id) throw conflict();
  }
  if (existing) {
    const [locked] =
      await tx`SELECT deleted_at FROM platform_accounts WHERE id=${existing.id} FOR NO KEY UPDATE`;
    if (!locked || locked.deleted_at) throw invalid();
    if (
      (
        await tx`SELECT 1 FROM (${disabledMethods(tx, existing.id)}) disabled WHERE lost=${provider}`
      ).length
    )
      throw invalid();
  }
  if (!account) {
    admit('registration');
    const id = randomUUID();
    account = { id, subject: provider === 'wallet' && !review ? providerId : id };
    await tx`INSERT INTO platform_accounts(id,subject) VALUES (${id},${account.subject})`;
  }
  if (!existing) {
    const linked =
      await tx`INSERT INTO platform_identities(account_id,provider,provider_id) VALUES (${account.id},${provider},${providerId}) ON CONFLICT DO NOTHING RETURNING account_id`;
    if (!linked.length) throw conflict();
  }
  await limitAuthAccount(tx, account.id);
  const token = secret(),
    expires = new Date(Date.now() + 3600000);
  if (linkHash) await tx`DELETE FROM platform_sessions WHERE token_hash=${linkHash}`;
  await tx`INSERT INTO platform_sessions(token_hash,owner,expires_at,device_label,login_method) VALUES (${sha256(token)},${account.subject},${expires},${deviceLabel(agent)},${linkHash ? null : provider})`;
  return { token, owner: account.subject, owner_id: account.id, expires_at: expires };
}

async function githubId(
  config: GithubLogin,
  redirect_uri: string,
  code: string,
  code_verifier: string,
) {
  try {
    const signal = AbortSignal.timeout(10000);
    const response = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { accept: 'application/json' },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri,
        code,
        code_verifier,
      }),
    });
    if (!response.ok) throw invalid();
    const { access_token } = z
      .object({ access_token: z.string().min(1) })
      .parse(await response.json());
    const profile = await fetch('https://api.github.com/user', {
      redirect: 'error',
      signal,
      headers: {
        authorization: 'Bearer ' + access_token,
        accept: 'application/vnd.github+json',
        'user-agent': 'Onleash-sign-in',
      },
    });
    if (!profile.ok) throw invalid();
    return String(
      z.object({ id: z.number().int().positive().safe() }).parse(await profile.json()).id,
    );
  } catch {
    throw invalid();
  }
}

export function registerAccounts(
  app: FastifyInstance,
  sql: Database,
  origin: string,
  owner: (header?: string) => Promise<string>,
  config?: GithubLogin,
) {
  const prefix = '/v1/platform';
  registerPasskeys(
    app,
    sql,
    config?.webOrigin ?? process.env.GITHUB_LOGIN_WEB_ORIGIN ?? origin,
    bearer,
    freshAccount,
    !!config,
  );
  const redirect_uri =
    (config?.webOrigin ? new URL(config.webOrigin).origin : origin) + '/auth/github/callback';
  app.post(prefix + '/auth/github/start', async (request) => {
    if (!config) throw new ApiError(503, 'unavailable', 'GitHub sign-in is not configured.');
    const { link } = z.object({ link: z.boolean() }).strict().parse(request.body);
    await limitAuthSource(sql, request.rateSource, 'start');
    const hash = link ? sha256(bearer(request.headers.authorization)) : null;
    if (hash) await sql.begin((tx) => freshAccount(tx, hash));
    const state = randomUUID(),
      verifier = secret(),
      code_challenge = challenge(verifier);
    await sql`INSERT INTO platform_challenges(id,subject,purpose,message,data,expires_at) VALUES (${state},'github','github',${code_challenge},${sql.json({ hash })},now()+interval '5 minutes')`;
    const parameters = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri,
      state,
      code_challenge,
      code_challenge_method: 'S256',
      scope: '',
      prompt: 'select_account',
    });
    return { state, verifier, url: 'https://github.com/login/oauth/authorize?' + parameters };
  });
  app.post(prefix + '/auth/github/verify', async (request) => {
    if (!config) throw invalid();
    await limitAuthSource(sql, request.rateSource, 'finish');
    const { state, verifier, code } = z
      .object({
        state: z.string().uuid(),
        verifier: z.string().regex(/^[\w-]{43}$/),
        code: z.string().min(1).max(512),
      })
      .strict()
      .parse(request.body);
    const [flow] = await sql<
      { hash: string | null }[]
    >`UPDATE platform_challenges SET consumed_at=now() WHERE id=${state} AND purpose='github' AND message=${challenge(verifier)} AND expires_at>now() AND consumed_at IS NULL RETURNING data->>'hash' AS hash`;
    if (!flow) throw invalid();
    const id = await githubId(config, redirect_uri, code, verifier);
    return sql.begin((tx) =>
      authenticateIdentity(
        tx,
        'github',
        id,
        state,
        flow.hash ?? undefined,
        request.headers['user-agent'],
      ),
    );
  });
  app.post(prefix + '/auth/recovery', async (request) => {
    const hash = sha256(bearer(request.headers.authorization));
    const input = recoveryInput.parse(request.body);
    const subject = await owner(request.headers.authorization);
    await rateLimit(sql, 'recovery:' + sha256(subject), 10);
    return recoverAccount(sql, hash, input, freshAccount, !!config);
  });
  app.get(prefix + '/me', async (request) => {
    const subject = await owner(request.headers.authorization);
    const [account] = await sql`SELECT id FROM platform_accounts WHERE subject=${subject}`;
    const identities = account
      ? await sql`SELECT provider,provider_id FROM platform_identities WHERE account_id=${account.id}`
      : [];
    const disabled = account ? await disabledMethods(sql, account.id) : [];
    return { owner: subject, owner_id: account?.id, identities, disabled_methods: disabled };
  });
  app.post(prefix + '/auth/delete-account', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    const subject = await owner(request.headers.authorization);
    const input = z
      .object({ expected_account: z.string().uuid(), confirm: z.literal(true) })
      .strict()
      .parse(request.body);
    await rateLimit(sql, 'delete-account:' + sha256(subject), 6);
    return deleteAccount(
      sql,
      sha256(bearer(request.headers.authorization)),
      subject,
      input.expected_account,
      freshAccount,
      !!config,
    );
  });
  app.post(prefix + '/auth/profile-export', async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    const { expected_account } = z
      .object({ expected_account: z.string().uuid() })
      .strict()
      .parse(request.body);
    const subject = await owner(request.headers.authorization);
    await rateLimit(sql, 'profile-export:' + sha256(subject), 6);
    const hash = sha256(bearer(request.headers.authorization));
    return sql.begin(async (tx) => {
      const account = await freshAccount(tx, hash);
      if (account.id !== expected_account || account.subject !== subject)
        throw new ApiError(403, 'denied', 'Account changed. Refresh settings before exporting.');
      // One statement keeps related rows consistent. Exclude credentials and other members.
      const [profile] =
        await tx`SELECT a.id AS account_id,a.created_at,statement_timestamp() AS exported_at,
        (SELECT coalesce(json_agg(i ORDER BY provider),'[]'::json) FROM (
          SELECT provider,provider_id,linked_at FROM platform_identities WHERE account_id=a.id
        ) i) AS identities,
        (SELECT coalesce(json_agg(w ORDER BY organization_id),'[]'::json) FROM (
          SELECT m.organization_id,o.name,m.role,m.created_at AS joined_at,o.archived_at
          FROM platform_memberships m JOIN organizations o ON o.id=m.organization_id
          WHERE m.subject=a.subject AND (o.archived_at IS NULL OR m.role='owner')
        ) w) AS workspaces,
        (SELECT coalesce(json_agg(g ORDER BY id),'[]'::json) FROM (
          SELECT id,name,description,created_at,disabled_at FROM platform_agents WHERE owner=a.subject
        ) g) AS agents
        FROM platform_accounts a WHERE a.id=${account.id}`;
      if (!profile) throw new ApiError(403, 'denied', 'Account unavailable.');
      return { version: 1, ...profile };
    });
  });
  app.get(prefix + '/auth/sessions', async (request) => {
    const subject = await owner(request.headers.authorization);
    return pageOf(
      await sql`WITH visible AS NOT MATERIALIZED (SELECT id,device_label,created_at,expires_at,token_hash=${sha256(bearer(request.headers.authorization))} AS current_session FROM platform_sessions WHERE owner=${subject} AND role='owner' AND expires_at>now()) ${pageOrder(sql, request.query, 100)}`,
      100,
    );
  });
  app.post(prefix + '/auth/sessions/revoke-all', async (request) => {
    const subject = await owner(request.headers.authorization);
    z.object({}).strict().parse(request.body);
    // Derived dashboard sessions reference these rows with ON DELETE CASCADE.
    await sql`DELETE FROM platform_sessions WHERE owner=${subject} AND role='owner'`;
    return { ok: true };
  });
  app.post(prefix + '/auth/sessions/revoke', async (request) => {
    const subject = await owner(request.headers.authorization);
    const { id } = z.object({ id: z.string().uuid().optional() }).strict().parse(request.body);
    await sql`DELETE FROM platform_sessions WHERE owner=${subject} AND role='owner' AND token_hash<>${sha256(bearer(request.headers.authorization))} AND ${id ? sql`id=${id}` : sql`true`}`;
    return { ok: true };
  });
}
