import type { TransactionSql } from 'postgres';
import { z } from 'zod';
import { ApiError } from './errors.js';
import type { Database } from './database.js';
import type { freshAccount } from './accounts.js';

export const recoveryInput = z
  .object({ expected_account: z.string().uuid(), lost: z.enum(['github', 'wallet']) })
  .strict();

export function disabledMethods(sql: Database | TransactionSql, account: string) {
  return sql`SELECT lost,min(created_at) AS created_at FROM (
    SELECT lost,created_at FROM platform_recovery_events WHERE account_id=${account} AND outcome='disabled'
    UNION ALL
    SELECT 'github',created_at FROM platform_provider_suspensions WHERE account_id=${account}
  ) methods GROUP BY lost`;
}

// Take the account lock before any session lock. A successful recovery deletes
// every owner session, including those of concurrent recovery callers.
export async function lockSessionAccount(tx: TransactionSql, hash: string) {
  await tx`SELECT a.id FROM platform_accounts a JOIN platform_sessions s ON s.owner=a.subject
    WHERE s.token_hash=${hash} AND s.role='owner' FOR NO KEY UPDATE OF a`;
}

export async function recoverAccount(
  sql: Database,
  hash: string,
  { lost, expected_account }: z.infer<typeof recoveryInput>,
  fresh: typeof freshAccount,
  githubEnabled: boolean,
) {
  const completed = await sql.begin(async (tx) => {
    await lockSessionAccount(tx, hash);
    const account = await fresh(tx, hash);
    const { proof, verified, active } = await sessionProof(tx, hash, account.id, githubEnabled);
    const allowed = expected_account === account.id && verified && proof !== lost && active(lost);
    await tx`INSERT INTO platform_recovery_events(account_id,lost,proof,outcome)
    VALUES (${account.id},${lost},${proof},${allowed ? 'disabled' : 'suspended'})`;
    if (allowed)
      await tx`DELETE FROM platform_sessions WHERE owner=${account.subject} AND role='owner'`;
    return allowed;
  });
  // A suspended claim is recorded without disabling the account or granting access.
  if (!completed)
    throw new ApiError(403, 'denied', 'Sign in again using a different enrolled method.');
  return { ok: true };
}

export async function sessionProof(
  tx: TransactionSql,
  hash: string,
  accountId: string,
  githubEnabled: boolean,
) {
  const [session] =
    await tx`SELECT login_method,login_passkey FROM platform_sessions WHERE token_hash=${hash}`;
  const proof = session!.login_method;
  const methods = await tx`SELECT provider FROM platform_identities i
    WHERE i.account_id=${accountId} AND i.provider NOT IN (
      SELECT lost FROM (${disabledMethods(tx, accountId)}) disabled)`;
  const active = (provider: string) => methods.some((m) => m.provider === provider);
  const verified =
    proof === 'passkey'
      ? !!(
          await tx`SELECT 1 FROM platform_passkeys WHERE account_id=${accountId} AND credential_id=${session!.login_passkey}`
        ).length
      : (proof === 'wallet' || (proof === 'github' && githubEnabled)) && active(proof);
  return { proof, verified, active };
}
