import { limitAuthAccount, limitAuthSource } from './auth-limits.js';
import { disabledMethods, lockSessionAccount } from './recovery.js';
import { deviceLabel } from './device.js';
import {
  generateRegistrationOptions,
  generateAuthenticationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
  type RegistrationResponseJSON,
  type AuthenticationResponseJSON,
} from '@simplewebauthn/server';
import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { bearer, freshAccount } from './accounts.js';
import { type Database, sha256 } from './database.js';
import { ApiError } from './errors.js';
const invalid = () => new ApiError(403, 'denied', 'Passkey unavailable or expired. Start again.');
export function registerPasskeys(
  app: FastifyInstance,
  sql: Database,
  url: string,
  session: typeof bearer,
  fresh: typeof freshAccount,
  githubEnabled: boolean,
) {
  const { origin, hostname: rpID } = new URL(url);
  const base = '/v1/platform/auth/passkeys/';
  const account = (header?: string) => sql.begin((tx) => fresh(tx, sha256(session(header))));
  app.post(base + 'list', async (req) => {
    const a = await account(req.headers.authorization);
    return {
      items:
        await sql`SELECT credential_id, created_at FROM platform_passkeys WHERE account_id=${a.id} ORDER BY created_at`,
    };
  });
  app.post(base + 'remove', async (req) => {
    const input = z.object({ credential_id: z.string() }).parse(req.body);
    await sql.begin(async (tx) => {
      const hash = sha256(session(req.headers.authorization));
      await lockSessionAccount(tx, hash);
      const a = await fresh(tx, hash);
      const removed =
        await tx`DELETE FROM platform_passkeys WHERE credential_id=${input.credential_id} AND account_id=${a.id} RETURNING credential_id`;
      if (!removed.length) return;
      const remaining = await tx`SELECT 1 FROM platform_identities i WHERE account_id=${a.id}
        AND i.provider NOT IN (SELECT lost FROM (${disabledMethods(tx, a.id)}) disabled)
        AND (provider='wallet' OR (provider='github' AND ${githubEnabled}))
        UNION ALL SELECT 1 FROM platform_passkeys WHERE account_id=${a.id} LIMIT 1`;
      if (!remaining.length)
        throw new ApiError(
          409,
          'conflict',
          'Add another sign-in method before removing your last passkey.',
        );
    });
    return { ok: true };
  });
  for (const op of ['login', 'enroll'] as const) {
    const purpose = 'passkey_' + op;
    app.post(base + op + '/start', async (req) => {
      await limitAuthSource(sql, req.rateSource, 'start');
      const a = op === 'enroll' ? await account(req.headers.authorization) : undefined;
      const id = randomUUID();
      const options = a
        ? await generateRegistrationOptions({
            rpID,
            rpName: 'onleash',
            userID: new TextEncoder().encode(a.id),
            userName: 'onleash ' + a.id.slice(0, 8),
            authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
            excludeCredentials: (
              await sql`SELECT credential_id FROM platform_passkeys WHERE account_id=${a.id}`
            ).map((k) => ({ id: k.credential_id })),
          })
        : await generateAuthenticationOptions({ rpID, userVerification: 'required' });
      await sql`INSERT INTO platform_challenges(id,subject,purpose,message,data,expires_at) VALUES(${id},${a?.id ?? 'login'},${purpose},${options.challenge},'{}',now()+interval '3 minutes')`;
      return { id, options };
    });
    app.post(base + op + '/finish', async (req) => {
      await limitAuthSource(sql, req.rateSource, 'finish');
      const { id, response } = z
        .object({ id: z.string().uuid(), response: z.object({ id: z.string() }).passthrough() })
        .parse(req.body);
      const a = op === 'enroll' ? await account(req.headers.authorization) : undefined;
      const [c] =
        await sql`DELETE FROM platform_challenges WHERE id=${id} AND purpose=${purpose} AND subject=${a?.id ?? 'login'} AND expires_at>now() RETURNING message`;
      if (!c) throw invalid();
      const expected = {
        expectedOrigin: origin,
        expectedRPID: rpID,
        expectedChallenge: c.message,
        requireUserVerification: true,
      };
      if (a) {
        const result = await verifyRegistrationResponse({
          ...expected,
          response: response as unknown as RegistrationResponseJSON,
        }).catch(() => {
          throw invalid();
        });
        if (!result.verified) throw invalid();
        const key = result.registrationInfo.credential;
        await sql.begin(async (tx) => {
          await fresh(tx, sha256(session(req.headers.authorization)));
          const rows =
            await tx`INSERT INTO platform_passkeys(credential_id,account_id,public_key,counter) VALUES(${key.id},${a.id},${Buffer.from(key.publicKey)},${key.counter}) ON CONFLICT DO NOTHING RETURNING credential_id`;
          if (!rows.length) throw invalid();
        });
        return { ok: true };
      }
      return sql.begin(async (tx) => {
        await tx`SELECT a.id FROM platform_accounts a JOIN platform_passkeys k ON k.account_id=a.id WHERE k.credential_id=${response.id} AND a.deleted_at IS NULL FOR NO KEY UPDATE OF a`;
        const [k] =
          await tx`SELECT k.*,a.subject FROM platform_passkeys k JOIN platform_accounts a ON k.account_id=a.id WHERE k.credential_id=${response.id} AND a.deleted_at IS NULL FOR UPDATE OF k`;
        if (!k) throw invalid();
        const auth = response as unknown as AuthenticationResponseJSON;
        if (auth.response?.userHandle !== Buffer.from(k.account_id).toString('base64url'))
          throw invalid();
        const result = await verifyAuthenticationResponse({
          ...expected,
          response: auth,
          credential: {
            id: k.credential_id,
            publicKey: new Uint8Array(k.public_key),
            counter: Number(k.counter),
          },
        }).catch(() => {
          throw invalid();
        });
        if (!result.verified) throw invalid();
        await limitAuthAccount(tx, k.account_id);
        await tx`UPDATE platform_passkeys SET counter=${result.authenticationInfo.newCounter} WHERE credential_id=${k.credential_id}`;
        const token = randomBytes(32).toString('base64url');
        await tx`INSERT INTO platform_sessions(token_hash,owner,expires_at,device_label,login_method,login_passkey) VALUES (${sha256(token)},${k.subject},now()+interval '1 hour',${deviceLabel(req.headers['user-agent'])},'passkey',${k.credential_id})`;
        return { token, owner: k.subject };
      });
    });
  }
}
