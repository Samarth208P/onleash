import { z } from 'zod';
import { assertMigrationReady, type Database } from './database.js';

const confirmation = z.tuple([
  z.string().uuid(),
  z
    .string()
    .regex(/^[1-9]\d{0,15}$/)
    .refine((id) => Number.isSafeInteger(Number(id))),
  z.string().uuid(),
  z.literal('--provider-confirmed'),
]);

// Maintenance only. Installation webhooks and user-submitted reports cannot
// establish loss of the separate GitHub login identity.
export async function suspendGithubLogin(sql: Database, argv: string[]) {
  const parsed = confirmation.safeParse(argv);
  if (!parsed.success)
    throw Error(
      'Provider confirmation required: suspend-github <account-uuid> <github-id> <case-uuid> --provider-confirmed',
    );
  const [account, provider, incident] = parsed.data;
  await assertMigrationReady(sql, AbortSignal.timeout(10000));
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'github:' + provider},0))`;
    const [owner] = await tx`SELECT a.subject FROM platform_accounts a
      JOIN platform_identities i ON i.account_id=a.id
      WHERE a.id=${account} AND a.deleted_at IS NULL AND i.provider='github' AND i.provider_id=${provider}
      FOR NO KEY UPDATE OF a`;
    if (!owner) throw Error('No matching active account and provider');
    const [record] = await tx`INSERT INTO platform_provider_suspensions(account_id,case_id)
      VALUES (${account},${incident}) ON CONFLICT DO NOTHING RETURNING account_id`;
    if (!record) {
      // Either unique constraint can conflict. Only the original pairing is a retry.
      const [retry] = await tx`SELECT 1 FROM platform_provider_suspensions
        WHERE account_id=${account} AND case_id=${incident}`;
      if (!retry) throw Error('Suspension case conflict');
      return { changed: false };
    }
    await tx`DELETE FROM platform_sessions WHERE owner=${owner.subject} AND role='owner'`;
    return { changed: true };
  });
}
