import type { TransactionSql } from 'postgres';

// The calling query joins platform_connections as c and locks it on apply.
// Keep the operation's replay record while any usable credential remains.
export function closedGrant(tx: TransactionSql) {
  return tx`least(c.revoked_at,c.expires_at)<=now()-interval '720 hours'
    AND NOT EXISTS (SELECT FROM platform_tokens WHERE connection_id=c.id AND expires_at>now())
    AND NOT EXISTS (SELECT FROM platform_codes WHERE connection_id=c.id AND consumed_at IS NULL AND expires_at>now())`;
}
