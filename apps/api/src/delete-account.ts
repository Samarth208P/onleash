import type { freshAccount } from './accounts.js';
import { sha256, type Database } from './database.js';
import { ApiError } from './errors.js';
import { lockSessionAccount, sessionProof } from './recovery.js';

export async function deleteAccount(
  sql: Database,
  hash: string,
  subject: string,
  expected: string,
  fresh: typeof freshAccount,
  githubEnabled: boolean,
) {
  return sql.begin(async (tx) => {
    // Match ownership transfer's team -> ownership -> session order.
    const teams =
      await tx`SELECT organization_id FROM platform_memberships WHERE subject=${subject} ORDER BY organization_id`;
    for (const team of teams)
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'team:' + team.organization_id},0))`;
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'organization:' + subject},0))`;
    await lockSessionAccount(tx, hash);
    const account = await fresh(tx, hash);
    const { verified } = await sessionProof(tx, hash, account.id, githubEnabled);
    if (!verified || account.id !== expected || account.subject !== subject)
      throw new ApiError(
        403,
        'denied',
        'Sign in again with an enrolled method before deleting your account.',
      );
    const memberships =
      await tx`SELECT m.organization_id,m.role,o.archived_at FROM platform_memberships m
     JOIN organizations o ON o.id=m.organization_id WHERE m.subject=${subject} ORDER BY m.organization_id`;
    if (memberships.some((m) => !teams.some((t) => t.organization_id === m.organization_id)))
      throw new ApiError(409, 'changed', 'Workspace membership changed. Refresh and try again.');
    const [last] =
      await tx`SELECT 1 FROM platform_memberships m JOIN organizations o ON o.id=m.organization_id
     WHERE m.subject=${subject} AND m.role='owner' AND o.archived_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM platform_memberships other WHERE other.organization_id=m.organization_id
       AND other.subject<>m.subject AND other.role='owner') LIMIT 1`;
    if (last)
      throw new ApiError(
        409,
        'last_owner',
        'Transfer or archive each workspace where you are the only owner.',
      );
    await tx`UPDATE platform_accounts SET deleted_at=clock_timestamp() WHERE id=${account.id}`;
    // Resolve owner-bound challenges before discarding session and identity
    // mappings. A verifier may already hold the challenge and need our account
    // lock. It will see the closure, and scheduled expiry removes that row.
    await tx`DELETE FROM platform_challenges WHERE id IN (
      SELECT c.id FROM platform_challenges c
      WHERE (c.purpose='agent' AND c.subject=${subject})
         OR (c.purpose='passkey_enroll' AND c.subject=${account.id})
         OR (c.purpose='login' AND c.subject IN (
           SELECT provider_id FROM platform_identities WHERE account_id=${account.id} AND provider='wallet'))
         OR (c.purpose IN ('wallet_link','github') AND c.data->>'hash' IN (
           SELECT token_hash FROM platform_sessions WHERE owner=${subject} AND role='owner'))
      FOR UPDATE OF c SKIP LOCKED
    )`;
    await tx`DELETE FROM platform_sessions WHERE owner=${subject} AND role='owner'`;
    await tx`DELETE FROM platform_passkeys WHERE account_id=${account.id}`;
    // Reserve retired provider identities without keeping raw IDs in the login map.
    const identities =
      await tx`SELECT provider,provider_id FROM platform_identities WHERE account_id=${account.id}`;
    for (const identity of identities)
      await tx`UPDATE platform_identities SET provider_id=${'deleted:' + sha256(identity.provider + ':' + identity.provider_id)}
       WHERE account_id=${account.id} AND provider=${identity.provider}`;
    await tx`UPDATE platform_invitations SET cancelled_at=clock_timestamp()
     WHERE (recipient=${account.id} OR issuer=${subject}) AND accepted_at IS NULL AND cancelled_at IS NULL`;
    await tx`DELETE FROM platform_github_setup WHERE actor=${subject}`;
    await tx`INSERT INTO platform_team_history(organization_id,actor,operation,target,allowed)
     SELECT organization_id,subject,'account_deleted',${account.id},true FROM platform_memberships WHERE subject=${subject}`;
    await tx`DELETE FROM platform_memberships WHERE subject=${subject}`;
    await tx`UPDATE platform_agents SET disabled_at=coalesce(disabled_at,clock_timestamp()),
     name='Deleted agent',description='',endpoint='' WHERE owner=${subject}`;
    // Enter normal retired-key retention without minting a usable replacement.
    // Keep the disable and rotation events distinct in the audit history.
    await tx`UPDATE platform_agents SET public_key='deleted:'||id WHERE owner=${subject}`;
    await tx`UPDATE platform_connections c SET revoked_at=clock_timestamp() FROM platform_agents a
     WHERE c.agent_id=a.id AND a.owner=${subject} AND c.revoked_at IS NULL`;
    await tx`DELETE FROM platform_tokens t USING platform_connections c,platform_agents a
     WHERE t.connection_id=c.id AND c.agent_id=a.id AND a.owner=${subject}`;
    await tx`DELETE FROM platform_codes t USING platform_connections c,platform_agents a
     WHERE t.connection_id=c.id AND c.agent_id=a.id AND a.owner=${subject}`;
    await tx`UPDATE platform_actions p SET state='cancelled' FROM platform_agents a
     WHERE p.agent_id=a.id AND a.owner=${subject} AND p.state IN ('pending','approved')`;
    // Workers lock jobs before checking the grant. Never wait for their row
    // locks while holding the grant. Roll back closure if any are finishing.
    const active = tx`SELECT j.id FROM platform_jobs j JOIN platform_agents a ON a.id=j.agent_id
      WHERE a.owner=${subject} AND j.state IN ('queued','running')`;
    await tx`UPDATE platform_jobs SET state='cancelled',error='owner_cancelled',result=NULL,
      lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp()
      WHERE id IN (${active} FOR UPDATE OF j SKIP LOCKED)`;
    if ((await tx`${active} LIMIT 1`).length)
      throw new ApiError(409, 'changed', 'Research is finishing. Try deleting your account again.');
    return { ok: true };
  });
}
