# Connected research workflow

Organization onboarding, managed agents and durable public-repository research extend reusable connections. ENS/account qualification retains its own approvals and evidence.

## Current completion boundary

| Original gap | Current state |
| --- | --- |
| Hosted GitHub qualification | API App credentials configured and real selected-repository access verified; web OAuth client settings and participant callback remain pending |
| Hosted managed research agent | Live function runtime, managed key proof, real public GitHub work and verified results passed |
| Automatic per-agent ENS | Approved journaled CLI sequence and deployment preflight implemented; live subname publication still needs reviewed permissions and operator approvals |
| Public governed account | Dedicated encrypted keys prepared; funding, grants, reviewed receipt deployment and public allowed/rejected evidence remain pending |
| Qualified admission | Complete local-fork qualification and signed receiver verification passed; public qualified admission remains pending |
| Execution after connecting | Live explicit Connect and run research queues one authorized job; ordinary Connect still grants access only |
| SaaS onboarding | Wallet-owned organization creation/key recovery and managed agent creation passed live; arbitrary third-party apps still require backend integration |
| Always-on assurance | Durable leases/retries, backups for migration and fail-closed checks added; free-tier limits and lack of production SLA remain |

```mermaid
flowchart LR
    O[Wallet owner] --> W[Create organization]
    W --> E[Publish immutable research event]
    O --> A[Create managed agent]
    E --> C[Review and approve connection]
    A --> C
    C --> J[Explicitly run research]
    J --> Q[Reserve quota and persist job]
    Q --> R[Worker rechecks permission]
    R --> T[Read pinned public commit]
    T --> V[Verify signature and source]
    V --> P[Recheck permission and publish result]
```

## Architecture and authority

`platform.ts` retains the connection protocol. `platform-workflows.ts` owns organization onboarding and task submission, `platform-worker.ts` owns execution/recovery, and `services/platform-runtime.ts` adapts the signed runtime. The API and worker share PostgreSQL transactions and leases. They never dispatch chain transactions. The receiving server keeps credentials private and gates every protected result read.

A wallet can create one organization and open its workspace. This establishes workspace ownership, not verification of a business. The organization key is displayed once. Wallet-owned key rotation recovers a lost response and invalidates the previous key and all organization sessions. Update receiving servers, then reopen the workspace. Existing administrator-provisioned organizations remain key-accessible and cannot be claimed by creating a similarly named workspace.

Managed creation proves the runtime's per-agent Ed25519 key before registration. The service retains its signing seed, as disclosed in the UI. External agents still register with their own key proof. Up to ten managed agents per wallet are allowed, including disabled agents. Disablement is permanent. Creation retries reuse an idempotency key; changed metadata conflicts.

The shared API-hosted runtime supports research/probes only. Its environment is the API project's trust boundary, not a separate custody boundary. It refuses receipt-executor seeds. On-chain execution requires a separately reviewed runtime and signer. No personal wallet key belongs in hosted services.

## HTTP contract

Publish an event with `research:run` permission and `github:owner/repository` resource. The scope is immutable. Existing `tasks:read` demonstration grants cannot execute research. The current task is deterministic `repo-summary-v1` over a **public** repository README at a pinned commit. It does not confer private-repository access or ENS/Bloxchain qualification.

All endpoints below use `/v1/platform`.

| Endpoint | Authority | Result |
| --- | --- | --- |
| `GET /capabilities` | Public | Configuration flags, never live readiness evidence |
| `POST /organizations` | Owner session | `{name}` → organization and one-time API key |
| `GET /organizations` | Owner session | That wallet's organization |
| `POST /organizations/:id/session` | Owner session | Owned organization workspace session |
| `POST /organizations/:id/key` | Owner session | Rotate integration key and revoke organization sessions |
| `POST /agents/managed` | Owner + Idempotency-Key | `{name,description?}` → agent after signed key-control probe |
| `POST /jobs` | Organization API key + Idempotency-Key | `{connection_id,access_token}` → durable job |
| `GET /jobs`, `GET /jobs/:id` | Organization key/session | Tenant-scoped metadata; report omitted |
| `POST /jobs/:id/result` | Organization API key | `{connection_id,access_token}` → report while grant/token remain active |
| `GET /owner/jobs` | Owner session | Owner's job history and reports |
| `POST /owner/jobs/:id/cancel` | Owner session | Cancel queued/running job and suppress late results |

Job views contain IDs, repository, `queued/running/succeeded/failed/cancelled` state, timestamps, result and public error code. Internal token hashes, leases and idempotency keys are omitted. Management history returns `result: null`; receiving applications must use protected result reads.

Submission atomically reserves one authorized call and stores the job/decision. Retries reuse that job without another charge. A connection can have three pending jobs. Queue lifetime is at most ten minutes, with three attempts and sixty-second leases. Execution is read-only and at-least-once: recovery may repeat a repository read. Failed/cancelled attempts retain their reservation in audit history.

The research portal offers **Connect and run research**. This explicit choice is retained with the PKCE flow in an HttpOnly cookie and queues one job after successful code exchange. If submission is uncertain, a retry reuses the same operation key. Ordinary **Connect with onleash** grants access without starting work. Neither action authorizes a chain transaction.

The worker validates observation freshness, rubric and one nonzero digest. Revocation, agent disablement, event closure, organization disablement, token expiry, cancellation or job expiry prevents dispatch or suppresses an in-flight result. Expired/replaced leases cannot publish. A public read already underway cannot be recalled; previously downloaded reports cannot be erased. Owners retain their own audit history.

## Setup and validation

Apply migration `0004_connected_workflows.sql` with the administrator connection, then `supabase/harden.sql`. API and worker must ship the same ledger. Existing grants, quotas and tokens are preserved. Never run tests against hosted data.

Set `LEASH_RUNTIME_URL` and `LEASH_RUNTIME_SECRET` on API/worker. Supply the matching origin/secret and independent `LEASH_AGENT_SEED` to the runtime. The shared API deployment serves `/agents/*` and `/runtime/health`; the independent worker processes jobs. See [runtime configuration](../packages/agent/README.md).

```powershell
$env:TEST_DATABASE_URL='postgres://leash:leash_local_only@127.0.0.1:5432/leash'
pnpm build:packages
pnpm --filter @onleash/api build
pnpm exec vitest run apps/api/test/platform-workflows.test.ts
node apps/web/test/platform-browser.mjs
```

The browser rehearsal uses disposable local data, software wallet signatures and real public GitHub research. It is not installed-wallet or hosted sponsor-qualification evidence.

## Operating limits and rollback

Existing free-tier stops and existing-hardware worker fallback remain. This release does not supply an uptime SLA, corporate verification, enterprise SSO, multi-member organization roles, billing, backups or on-call operations. A third-party app still needs its protected backend integration; use the example portal as a starter.

Rollback requires a migration-0004-compatible API/worker; the readiness ledger rejects older builds. Disable runtime configuration to stop new managed operations and research dispatch. Retain authorization history and do not drop tables as rollback. Automatic public ENS/account provisioning remains gated by separate operator approvals and reviewed operational signers.

For an approved qualification request, `pnpm --filter @onleash/api chain complete <request-uuid> --broadcast` coordinates the existing account, policy, publication, receipt authorization and receipt commands. Each retains approval checks and journal recovery. It stops on unverified readback or expired approval and never claims admission; refresh and independent receiver verification follow. See the [signer runbook](identity-governance-operations.md).
