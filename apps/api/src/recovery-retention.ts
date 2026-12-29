import { retentionOptions, type RetentionOptions } from './retention-options.js';
import type { Database } from './database.js';

// Age alone cannot release a sign-in restriction. Keep reviewed records visible
// on subsequent passes and leave case decisions to the private review log.
export async function suppressionReview(sql: Database, account: string) {
  const [counts] = await sql<
    {
      retiredIdentities: number;
      releasedIdentities: number;
      unexpectedIdentities: number;
      disabledMethods: number;
      providerSuspensions: number;
    }[]
  >`SELECT
    (count(i.provider) FILTER (WHERE a.deleted_at<=now()-interval '336 hours'
      AND i.provider_id ~ '^deleted:[0-9a-f]{64}$'))::int AS "retiredIdentities",
    (count(i.provider) FILTER (WHERE a.deleted_at IS NOT NULL
      AND i.provider_id !~ '^deleted:[0-9a-f]{64}$'))::int AS "unexpectedIdentities",
    (SELECT count(*)::int FROM platform_registration_reviews r WHERE r.account_id=a.id
      AND r.reviewed_at<=now()-interval '336 hours') AS "releasedIdentities",
    (SELECT count(*)::int FROM platform_recovery_events e WHERE e.account_id=a.id
      AND e.outcome='disabled' AND e.created_at<=now()-interval '336 hours') AS "disabledMethods",
    (SELECT count(*)::int FROM platform_provider_suspensions s WHERE s.account_id=a.id
      AND s.created_at<=now()-interval '336 hours') AS "providerSuspensions"
    FROM platform_accounts a LEFT JOIN platform_identities i ON i.account_id=a.id
    WHERE a.id=${account} GROUP BY a.id`;
  return counts;
}

export async function recoveryRetention(
  sql: Database,
  account: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Account');
  return sql.begin(async (tx) => {
    if (apply) {
      const [access] =
        await tx`SELECT has_table_privilege('platform_recovery_events','DELETE') AS allowed`;
      if (!access?.allowed) throw Error('Maintenance access required');
      await tx`SELECT set_config('onleash.recovery_retention',${account}::uuid::text,true)`;
    }
    const rows = await tx<{ id: string }[]>`SELECT id FROM platform_recovery_events
      WHERE account_id=${account} AND outcome='suspended' AND created_at<=now()-interval '720 hours'
      ORDER BY created_at,id LIMIT ${batch} ${apply ? tx`FOR UPDATE SKIP LOCKED` : tx``}`;
    if (apply && rows.length) {
      await tx`DELETE FROM platform_recovery_events WHERE account_id=${account}
        AND id IN ${tx(rows.map((row) => row.id))}`;
    }
    const proofs = await tx<{ id: string }[]>`SELECT id FROM platform_recovery_events
      WHERE account_id=${account} AND outcome='disabled' AND proof IS NOT NULL
        AND created_at<=now()-interval '720 hours'
      ORDER BY created_at,id LIMIT ${batch} ${apply ? tx`FOR UPDATE SKIP LOCKED` : tx``}`;
    if (apply && proofs.length)
      await tx`UPDATE platform_recovery_events SET proof=NULL WHERE account_id=${account}
        AND id IN ${tx(proofs.map((row) => row.id))}`;
    const reviews = await tx<
      { provider: string }[]
    >`SELECT provider FROM platform_registration_reviews
      WHERE account_id=${account} AND reviewed_at<=now()-interval '720 hours' AND case_ref IS NOT NULL
      ORDER BY reviewed_at,provider LIMIT ${batch} ${apply ? tx`FOR UPDATE SKIP LOCKED` : tx``}`;
    if (apply && reviews.length)
      await tx`UPDATE platform_registration_reviews SET case_ref=NULL, recorded_by=NULL
        WHERE account_id=${account} AND provider IN ${tx(reviews.map((row) => row.provider))}`;
    return {
      applied: apply,
      claims: rows.length,
      proofs: proofs.length,
      registrationReviews: reviews.length,
    };
  });
}
