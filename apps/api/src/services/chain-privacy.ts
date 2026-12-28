import { chainPrivacy } from '@leash/identity';
import type { Database } from '../database.js';
import { ApiError } from '../errors.js';

/** Created atomically with the request. Never regenerate on a retry or a read. */
export async function readChainBinding(sql: Database, requestId: string, organization: string) {
  const [row] = await sql<{ opening: string }[]>`SELECT s.data->>'opening' AS opening FROM steps s
    JOIN agent_requests r ON r.id=s.request_id
    WHERE s.request_id=${requestId} AND r.organization_id=${organization} AND s.name='chain-privacy-v1'`;
  if (!row) return;
  return { opening: row.opening, ...chainPrivacy(requestId, row.opening) };
}

export async function requireChainBinding(sql: Database, requestId: string, organization: string) {
  const binding = await readChainBinding(sql, requestId, organization);
  if (!binding)
    throw new ApiError(409, 'approval_unavailable', 'Create a new request for private publication');
  return binding;
}
