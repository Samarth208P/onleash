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

With migration 0012 an owner can create up to three workspaces. The creation transaction locks the account's allocation before counting memberships. Joined workspaces appear alongside owned ones and do not count toward the ownership limit. The organization key is displayed once. Rotation invalidates the previous key and that workspace's sessions. Administrator-provisioned organizations remain key-accessible and cannot be claimed by creating a similarly named workspace.

### Invite a teammate

1. Ask the recipient to sign in and share their account ID from **Workspaces → Your organizations**. No integration key is needed.
2. Open **Manage team**, paste the ID and select a role. Owners can invite members or admins. Admins can invite members. Five seats include the owner and pending invitations.
3. Copy the private link before closing the panel. Share it directly with the recipient. It expires after 24 hours. Cancel and reissue a lost link.
4. The recipient opens the link while signed in, reviews the workspace name and role, then chooses **Accept invitation**. If sign-in loses the link, open it again after signing in.
5. Owners can change roles and remove admins or members. Admins may remove ordinary members. Removing someone ends their workspace sessions and revokes all connections from their agents to that workspace. Old event links cannot reconnect a removed account. After a new invitation is accepted, use a fresh event or agent pair. Revoked connections stay revoked. Removing or demoting an admin cancels their outstanding invitations.
6. In **Manage team → Team history**, review the outcome and local time. Expand a row for the acting account ID and target ID. Cancellations reference an invitation ID. Other actions reference an account ID. Owners and admins can load ten older records at a time. The API returns them under `history.items` with `history.next_cursor` for the next GET request's `cursor` parameter.

Removal leaves personal agents, other workspaces and existing receipts intact. Workers check revoked connections before executing queued work and before posting a GitHub comment. Research and GitHub read results that arrive after removal are discarded. A write that has already passed its final authorization check may still reach the provider. Review the receipt or unresolved status before taking further action.

The personal session authenticates GET and POST `/v1/platform/organizations/:id/team`. GET returns the roster and pending invitations to managers. POST accepts `invite` with account and role, `cancel` with invitation ID, `preview` or `accept` with token, `change` with account and role, or `remove` with account. Account and invitation identifiers are UUIDs. Links carry the token in a URL fragment. Only its digest is stored. The workspace session and integration key cannot manage the team.

### Multiple GitHub installations

One installation is the default. Apply migration 0046 before starting the new API and worker. Set `ONLEASH_MULTI_INSTALLATIONS=true` on both for up to three installations per workspace. The [local Compose stack](../compose.local.yaml) passes this setting to both processes. Recreate the API and worker after changing it. Keep `ONLEASH_ACTIONS_ENABLED=false` until external dispatch is separately approved. The installation setting alone never enables provider writes.

1. As an owner or admin, open **Manage team** and complete GitHub setup for one repository per installation. Repeat for each additional installation. Two active bindings cannot share an installation, and a workspace cannot bind the same repository twice.
2. Publish an event with the exact approved resource, such as `github:acme/docs`. Use separate events for other repositories. The connection records the matching binding at creation. Pairing and dispatch require this same binding, workspace, app and repository. The client cannot choose another installation.
3. Under **Connected GitHub repositories**, disconnect just the affected repository. Provider removal events likewise affect only matching bindings. An existing connection cannot move to a replacement installation. Reconnect the repository and issue a new event invitation. Previous approvals do not carry over.
4. Disabling the preview pauses higher slots. Review them before re-enabling. Disconnect unwanted bindings individually. This leaves the GitHub App installed and does not erase existing content or receipts.

Migration preserves the original installation in slot one. It pins existing live connections only when the matching active binding was created no later than the connection. Unmatched grants require a fresh invitation for GitHub actions. Other connection permissions are unchanged.

### Custom member roles

Set `ONLEASH_CUSTOM_ROLES=true` on the API after applying migration 0045 and matching grants to preview this feature. With the flag off, existing definitions have no effect. Only the owner can create, edit, delete and assign roles in **Manage team**. Each workspace supports up to 20 named roles. Give roles descriptive names without personal or customer information.

1. Choose **Create a custom role**. A new role adds no permissions by default. Members retain their usual event viewing access.
2. Choose event management, activity access or both. Activity includes workspace connections, jobs and action history. Only roles with activity access may additionally revoke connections. Revocation is permanent.
3. Select the role beside an existing member and choose **Apply role**. Review the account and permissions. The next authorized request uses the current assignment. Refresh open dashboards to update controls.
4. To remove access, choose **No custom role** and apply. Editing affects all assigned members. Deletion clears assignments. Promotion clears a member's custom assignment. The built-in owner, admin and integration roles cannot receive custom grants.
5. Use **Team history** to inspect the actor, target and permission changes. Definition changes target a role ID. Assignments target an account ID. Team history follows the existing retention window.

Custom permissions cannot grant personal agent approvals, qualification management, notification settings, team administration, key rotation, ownership or installation management.

### Transfer ownership or change workspace settings

Use **Workspaces → Your organizations**. Sign out and back in if the last sign-in was five minutes ago or longer. Only personal sessions can change ownership, workspace settings and integration keys.

1. In **Manage team**, the owner chooses **Offer ownership** beside an existing member or admin. Only one offer can be pending. It expires in five minutes. The owner can cancel and the recipient can decline.
2. The recipient signs in, chooses **Refresh organizations**, verifies the workspace and sender, and explicitly accepts. The recipient must own fewer than three active workspaces. A removed recipient cannot use an old offer after rejoining.
3. Acceptance makes the previous owner a member, cancels their pending invitations, revokes the integration key and ends workspace sessions. The new owner uses **Rotate integration key** to issue a replacement and updates integrations. Existing agent grants and personal approvals stay with their original actors.
4. To stop key access without issuing another secret, choose **Revoke integration key**. This also ends workspace sessions. Key rotation displays the replacement once.
5. Owners can rename a workspace in **Workspace settings**. To archive, type its current name. This disables new work and access, cancels outstanding invitations and transfers, and releases the active ownership slot. Under **Archived workspaces**, the owner can review team history. After 14 days, [archive cleanup](retention.md#archived-workspace-settings) can replace the name with a label showing the first eight characters of the workspace ID. There is no self-service restore. Archiving also clears pending GitHub setup and [releases the installation](retention.md#github-binding-cleanup). Connecting it elsewhere requires fresh verification and consent. Archiving cannot recall a request already sent to a provider.

Use POST under `/v1/platform/organizations/:id` with a personal session. The `/transfer` endpoint accepts `offer` with an account UUID, then `accept`, `decline` or `cancel` with the offer ID. GET `/v1/platform/organizations` lists pending transfers for the two parties. POST `/key` accepts `rotate` (default) or `revoke`. POST `/settings` accepts `rename` with the new name or `archive` with the current name. Send the operation in the JSON `action` field.

Managed creation proves the runtime's per-agent Ed25519 key before registration. The service retains its signing seed, as disclosed in the UI. External agents still register with their own key proof. Up to ten managed agents per wallet are allowed, including disabled agents. Disablement is permanent. Creation retries reuse an idempotency key; changed metadata conflicts.

The shared API-hosted runtime supports research/probes only. Its environment is the API project's trust boundary, not a separate custody boundary. It refuses receipt-executor seeds. On-chain execution requires a separately reviewed runtime and signer. No personal wallet key belongs in hosted services.

## HTTP contract

Publish an event with `research:run` permission and `github:owner/repository` resource. The scope is immutable. Existing `tasks:read` demonstration grants cannot execute research. The current task is deterministic `repo-summary-v1` over a **public** repository README at a pinned commit. It does not confer private-repository access or ENS/Bloxchain qualification.

All endpoints below use `/v1/platform`.

| Endpoint | Authority | Result |
| --- | --- | --- |
| `GET /capabilities` | Public | Configuration flags, never live readiness evidence |
| `POST /organizations` | Owner session | `{name}` → organization and one-time API key |
| `GET /organizations` | Personal session | Current memberships with organization ID, name and role, oldest first |
| `POST /organizations/:id/session` | Personal session | Open a workspace as the authenticated member. Recheck membership and role on each dashboard request. |
| `GET /organization/context` | Workspace session or organization key | Active organization ID, name and role. Key access returns `integration`. |
| `GET /organization/usage-trends` | Owner, admin or integration | Optional seven-day execution totals for the authenticated workspace. See [usage trends](organization-quickstart.md#workspace-usage-trends). |
| `POST /organizations/:id/key` | Workspace owner's personal session | Rotate integration key and revoke organization sessions |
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

Apply all migrations listed by the [candidate API](../apps/api/src/database.ts) using the migration login, then run `supabase/harden.sql` for hosted deployments. Stop incompatible writers first. The legacy map remains read-only. Existing dashboard sessions must be reopened after upgrade. Human workspace sessions expire with the originating sign-in or after one hour, whichever comes first. Key-based sessions are separate. Never run tests against hosted data.

Set `LEASH_RUNTIME_URL` and `LEASH_RUNTIME_SECRET` on API/worker. Supply the matching origin/secret and independent `LEASH_AGENT_SEED` to the runtime. The shared API deployment serves `/agents/*` and `/runtime/health`; the independent worker processes jobs. See [runtime configuration](../packages/agent/README.md).

```powershell
$env:TEST_DATABASE_URL='postgres://leash:leash_local_only@127.0.0.1:5432/leash'
pnpm build:packages
pnpm --filter @leash/api build
pnpm exec vitest run apps/api/test/platform-workflows.test.ts
node apps/web/test/platform-browser.mjs
```

The browser rehearsal uses disposable local data, software wallet signatures and real public GitHub research. It is not installed-wallet or hosted sponsor-qualification evidence.

## Operating limits and rollback

Existing free-tier stops and existing-hardware worker fallback remain. This release does not supply an uptime SLA, corporate verification, enterprise SSO, multi-member organization roles, billing, backups or on-call operations. A third-party app still needs its protected backend integration; use the example portal as a starter.

Rollback requires an API and worker compatible with the exact deployed ledger. See [change review](change-review.md). The readiness ledger rejects older builds. Disable runtime configuration to stop new managed operations and research dispatch. Retain authorization history and do not drop tables as rollback. Automatic public ENS/account provisioning remains gated by separate operator approvals and reviewed operational signers. See the [tenant boundary matrix and compatibility rehearsal](tenant-isolation.md).

For an approved qualification request, `pnpm --filter @leash/api chain complete <request-uuid> --broadcast` coordinates the existing account, policy, publication, receipt authorization and receipt commands. Each retains approval checks and journal recovery. It stops on unverified readback or expired approval and never claims admission; refresh and independent receiver verification follow. See the [signer runbook](identity-governance-operations.md).

## Revise a proposed GitHub comment

If the text needs work, choose **Reject** in Approvals. Wait for the original request to show **Rejected**. Ask the paired assistant or workspace integration to submit the edited body with a new idempotency key. Use that new key again for retries of the same draft. The agent owner must review the new request ID, destination and exact text before choosing **Approve once**.

If another session already approved the original, check its outcome before submitting anything else. A replacement cannot retract a published comment. Reconcile uncertain outcomes first to avoid a duplicate post.
