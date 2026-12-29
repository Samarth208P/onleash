import { z } from 'zod';
import { assertMigrationReady, type Database } from './database.js';
import { disabledMethods } from './recovery.js';

const review = z.tuple([
  z.string().uuid(),
  z.enum(['github', 'wallet']),
  z.string().regex(/^CASE-[1-9][0-9]{0,11}$/),
  z.literal('--reviewed'),
]);

export async function releaseRegistration(sql: Database, argv: string[]) {
  const input = review.safeParse(argv);
  if (!input.success)
    throw Error(
      'Expected release-registration <closed-account-id> github|wallet CASE-<number> --reviewed',
    );
  const [account, provider, ref] = input.data;
  await assertMigrationReady(sql, AbortSignal.timeout(10000));
  return sql.begin(async (tx) => {
    // Move only this closure's marker. A later closure creates its own hold.
    const [marker] = await tx`DELETE FROM platform_identities i USING platform_accounts a
      WHERE i.account_id=a.id AND a.id=${account} AND a.deleted_at IS NOT NULL
      AND i.provider=${provider} AND i.provider_id ~ '^deleted:[0-9a-f]{64}$'
      AND NOT EXISTS (SELECT FROM (${disabledMethods(tx, account)}) d WHERE d.lost=${provider})
      RETURNING i.provider_id`;
    if (!marker) throw Error('No eligible registration hold');
    const [record] =
      await tx`INSERT INTO platform_registration_reviews(account_id,provider,marker,case_ref)
      VALUES (${account},${provider},${marker.provider_id},${ref})
      ON CONFLICT DO NOTHING RETURNING reviewed_at`;
    if (!record) throw Error('Registration review conflict');
    return { released: true, provider, reviewed_at: record.reviewed_at };
  });
}
