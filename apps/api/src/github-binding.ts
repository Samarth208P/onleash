import type { TransactionSql } from 'postgres';
import type { Database } from './database.js';
import { plan } from './plan.js';

// All callers join connection c to its event e and installation b. Keep the
// dashboard, pairing and worker checks in sync, including after an app change.
export function activeGithubBinding(
  sql: Database | TransactionSql,
  app = process.env.ONLEASH_GITHUB_APP_ID,
) {
  return sql`b.id=c.github_binding_id AND b.organization_id=e.organization_id
    AND b.slot<=${plan.installations} AND b.revoked_at IS NULL
    AND b.app_id::text=${app ?? ''} AND c.resource='github:' || b.repository`;
}
