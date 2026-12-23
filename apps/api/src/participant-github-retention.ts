import type { Database } from './database.js';
import { retentionOptions, type RetentionOptions } from './retention-options.js';

export async function participantGithubRetention(
  sql: Database,
  workspace: string,
  options: RetentionOptions = {},
) {
  const { apply, batch } = retentionOptions(options, 'Workspace');
  return sql.begin(async (tx) => {
    // A used setup nonce protects the callback. Installation access can
    // outlive that callback because refreshes run until the request deadline.
    const nonces = await tx<{ nonce: string }[]>`SELECT n.nonce FROM github_install_nonces n
      JOIN agent_requests r ON r.id=n.request_id
      WHERE r.organization_id=${workspace}
        AND greatest(r.setup_expires_at,n.used_at)<=now()-interval '336 hours'
      ORDER BY n.used_at,n.nonce LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF r,n SKIP LOCKED` : tx``}`;
    const installations = await tx<{ request_id: string }[]>`
      SELECT i.request_id FROM github_installations i
      JOIN agent_requests r ON r.id=i.request_id
      WHERE r.organization_id=${workspace}
        AND greatest(r.deadline,r.setup_expires_at,i.verified_at)<=now()-interval '336 hours'
        AND NOT EXISTS (SELECT FROM check_runs c WHERE c.request_id=r.id
          AND (c.state IN ('queued','running') OR c.completed_at IS NULL
            OR c.completed_at>now()-interval '336 hours'))
        AND NOT EXISTS (SELECT FROM outbox b WHERE b.request_id=r.id AND b.state<>'delivered')
      ORDER BY r.deadline,i.request_id LIMIT ${batch}
      ${apply ? tx`FOR UPDATE OF r,i SKIP LOCKED` : tx``}`;
    if (apply && nonces.length)
      await tx`DELETE FROM github_install_nonces WHERE nonce IN ${tx(nonces.map((row) => row.nonce))}`;
    if (apply && installations.length)
      await tx`DELETE FROM github_installations WHERE request_id IN ${tx(installations.map((row) => row.request_id))}`;
    return { applied: apply, nonces: nonces.length, installations: installations.length };
  });
}
