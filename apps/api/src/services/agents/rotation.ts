import { createPublicKey, verify, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from '../../database.js';
import { sha256 } from '../../database.js';
import { bearer, freshAccount } from '../../accounts.js';
import { ApiError } from '../../errors.js';
const invalid = () =>
  new ApiError(403, 'denied', 'Rotation requires current and replacement key proofs.');
const sig = z.string().regex(/^[A-Za-z0-9_-]{86}$/);
const params = z.object({ id: z.string().uuid() });
export function registerRotation(
  app: FastifyInstance,
  sql: Database,
  owner: (header?: string) => Promise<string>,
  origin: string,
) {
  const base = '/v1/platform/agents/:id/keys';
  app.post('/v1/platform/owner/pause', async (req) => {
    const who = await owner(req.headers.authorization);
    await sql`UPDATE platform_agents SET paused_at=now() WHERE owner=${who} AND disabled_at IS NULL AND paused_at IS NULL`;
    return { ok: true };
  });
  app.post(base + '/challenge', async (req) => {
    const who = await owner(req.headers.authorization);
    const { id } = params.parse(req.params);
    const { public_key } = z
      .object({ public_key: z.string().max(2048).startsWith('-----BEGIN PUBLIC KEY-----') })
      .strict()
      .parse(req.body);
    let replacement: string;
    try {
      const key = createPublicKey(public_key);
      if (key.asymmetricKeyType !== 'ed25519') throw invalid();
      replacement = key.export({ format: 'pem', type: 'spki' }).toString();
    } catch {
      throw invalid();
    }
    const [agent] =
      await sql`SELECT public_key FROM platform_agents WHERE id=${id} AND owner=${who} AND NOT managed AND disabled_at IS NULL`;
    if (!agent || agent.public_key === replacement) throw invalid();
    const nonce = randomUUID(),
      expires = new Date(Date.now() + 300000);
    const message = [
      'onleash external key change v1',
      origin,
      who,
      id,
      sha256(agent.public_key),
      sha256(replacement),
      nonce,
      expires.toISOString(),
      'Revoke existing connections.',
    ].join('\n');
    await sql`INSERT INTO platform_challenges(id,subject,purpose,message,data,expires_at) VALUES(${nonce},${who},'rotate',${message},${sql.json({ id, previous: agent.public_key, replacement })},${expires})`;
    return { message, challenge_id: nonce, expires_at: expires };
  });
  app.post(base + '/rotate', async (req) => {
    const who = await owner(req.headers.authorization);
    const { id } = params.parse(req.params);
    const proof = z
      .object({ challenge_id: z.string().uuid(), signature: sig, previous_signature: sig })
      .strict()
      .parse(req.body);
    return sql.begin(async (tx) => {
      await freshAccount(tx, sha256(bearer(req.headers.authorization)));
      const [c] =
        await tx`SELECT message,data FROM platform_challenges WHERE id=${proof.challenge_id} AND subject=${who} AND purpose='rotate' AND expires_at>now() AND consumed_at IS NULL FOR UPDATE`;
      if (
        !c ||
        c.data.id !== id ||
        !verify(
          null,
          Buffer.from(c.message),
          c.data.previous,
          Buffer.from(proof.previous_signature, 'base64url'),
        ) ||
        !verify(
          null,
          Buffer.from(c.message),
          c.data.replacement,
          Buffer.from(proof.signature, 'base64url'),
        )
      )
        throw invalid();
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${c.data.replacement},0))`;
      if (
        (await tx`SELECT 1 FROM platform_agent_keys WHERE public_key=${c.data.replacement}`).length
      )
        throw invalid();
      const rows =
        await tx`UPDATE platform_agents SET public_key=${c.data.replacement} WHERE id=${id} AND owner=${who} AND public_key=${c.data.previous} AND NOT managed AND disabled_at IS NULL RETURNING id`;
      if (!rows.length) throw invalid();
      await tx`UPDATE platform_challenges SET consumed_at=now() WHERE id=${proof.challenge_id}`;
      await tx`UPDATE platform_connections SET revoked_at=now() WHERE agent_id=${id} AND revoked_at IS NULL`;
      await tx`UPDATE platform_actions SET state='cancelled' WHERE agent_id=${id} AND state IN ('pending','approved')`;
      return { ok: true };
    });
  });
}
