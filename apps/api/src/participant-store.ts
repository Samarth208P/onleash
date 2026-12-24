import { ApiError } from './errors.js';
import type { ConsentRecord, ConsentStore } from '@leash/operator';
import type { Database, RequestRow } from './database.js';

export interface InstallationRecord {
  requestId: string;
  installationId: number;
  githubUserId: number;
  githubLogin: string;
  repo: string;
  permissions: Record<string, string>;
  repositorySelection: 'all' | 'selected';
  verifiedAt: Date;
}
/** Storage for migration 0002. Implemented over SQL here and in memory in tests. */
export interface ParticipantStore {
  consent: ConsentStore;
  /** True only for the first use of a nonce. */
  consumeNonce(nonce: string, requestId: string): Promise<boolean>;
  saveInstallation(record: InstallationRecord): Promise<void>;
  getInstallation(requestId: string): Promise<InstallationRecord | null>;
  getRequest(requestId: string): Promise<RequestRow | null>;
}

export function sqlParticipantStore(sql: Database): ParticipantStore {
  return {
    consent: {
      save: async (r) => {
        await sql.begin(async (tx) => {
          const [request] =
            await tx`SELECT r.id FROM agent_requests r JOIN organizations o ON o.id=r.organization_id
            WHERE r.id=${r.requestId} AND o.id=${r.organizationId} AND NOT o.disabled AND r.latest_run_id IS NULL
            AND least(r.deadline,r.setup_expires_at)>clock_timestamp() FOR UPDATE OF r`;
          if (!request) throw new ApiError(409, 'request_locked', 'Operator consent is closed');
          const [stored] =
            await tx`INSERT INTO consent_records(request_id, organization_id, operator, statement_sha256, signature, verified_at, expires_at, revoked_at)
            VALUES (${r.requestId}, ${r.organizationId}, ${r.operator}, ${r.statementSha256}, ${r.signature}, ${r.verifiedAt}, ${r.expiresAt}, NULL)
            ON CONFLICT (request_id) DO UPDATE SET verified_at=excluded.verified_at
            WHERE consent_records.revoked_at IS NULL AND lower(consent_records.operator)=lower(excluded.operator)
            AND consent_records.statement_sha256=excluded.statement_sha256 RETURNING request_id`;
          if (!stored)
            throw new ApiError(
              409,
              'consent_locked',
              'Consent was revoked or already belongs to another operator',
            );
        });
      },
      get: async (requestId) => {
        const [row] = await sql<
          {
            request_id: string;
            organization_id: string;
            operator: `0x${string}`;
            statement_sha256: string;
            signature: `0x${string}`;
            verified_at: Date;
            expires_at: Date;
            revoked_at: Date | null;
          }[]
        >`SELECT * FROM consent_records WHERE request_id = ${requestId}`;
        return row
          ? ({
              requestId: row.request_id,
              organizationId: row.organization_id,
              operator: row.operator,
              statementSha256: row.statement_sha256,
              signature: row.signature,
              verifiedAt: row.verified_at,
              expiresAt: row.expires_at,
              revokedAt: row.revoked_at,
            } satisfies ConsentRecord)
          : null;
      },
    },
    consumeNonce: async (nonce, requestId) =>
      (
        await sql`INSERT INTO github_install_nonces(nonce, request_id) VALUES (${nonce}, ${requestId})
          ON CONFLICT (nonce) DO NOTHING RETURNING nonce`
      ).length === 1,
    saveInstallation: async (r) => {
      await sql`INSERT INTO github_installations(request_id, installation_id, github_user_id, github_login, repo, permissions, repository_selection, verified_at)
        VALUES (${r.requestId}, ${r.installationId}, ${r.githubUserId}, ${r.githubLogin}, ${r.repo}, ${sql.json(r.permissions)}, ${r.repositorySelection}, ${r.verifiedAt})
        ON CONFLICT (request_id) DO UPDATE SET installation_id = EXCLUDED.installation_id, github_user_id = EXCLUDED.github_user_id,
          github_login = EXCLUDED.github_login, repo = EXCLUDED.repo, permissions = EXCLUDED.permissions,
          repository_selection = EXCLUDED.repository_selection, verified_at = EXCLUDED.verified_at`;
    },
    getInstallation: async (requestId) => {
      const [row] = await sql<
        {
          installation_id: string;
          github_user_id: string;
          github_login: string;
          repo: string;
          permissions: Record<string, string>;
          repository_selection: 'all' | 'selected';
          verified_at: Date;
        }[]
      >`SELECT * FROM github_installations WHERE request_id = ${requestId}`;
      return row
        ? {
            requestId,
            // bigint columns arrive as strings; GitHub IDs fit in a safe integer.
            installationId: Number(row.installation_id),
            githubUserId: Number(row.github_user_id),
            githubLogin: row.github_login,
            repo: row.repo,
            permissions: row.permissions,
            repositorySelection: row.repository_selection,
            verifiedAt: row.verified_at,
          }
        : null;
    },
    getRequest: async (requestId) =>
      (
        await sql<
          RequestRow[]
        >`SELECT * FROM agent_requests WHERE id = ${requestId} AND input IS NOT NULL`
      )[0] ?? null,
  };
}
