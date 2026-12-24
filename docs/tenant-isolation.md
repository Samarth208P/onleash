# Workspace isolation and rollback

[Tracker](TRACKER.md) · [Release gates](RELEASE-CHECKLIST.md) · [Workspace roles](DECISIONS.md#workspace-permissions)

## Where access is enforced

The API selects a workspace from a verified credential or checks a personal account against a requested workspace. Workers use persisted grants. PostgreSQL enforces relationships between records. All tenants share the application login. A person with that login can query multiple workspaces directly. Keep it server-side. Hosted row policies grant the backend role access across workspaces and do not implement per-user filtering.

| Surface | Authority and scope | Isolation check |
| --- | --- | --- |
| [Personal identity](../apps/api/src/accounts.ts) and [passkeys](../apps/api/src/passkeys.ts) | A live personal session resolves the account subject. Linked identity and credential changes require fresh proof. | A workspace key cannot act as a personal session. Account sessions, identities and passkeys are filtered to the account. |
| [Dashboard](../apps/api/src/workspace-policy.ts) | A delegated session needs its live parent, current membership, an active organization and permission for the operation. Key sessions are a distinct integration principal. | Removal and parent logout end access. Demotion applies on the next request. |
| [Team](../apps/api/src/team.ts) and [ownership](../apps/api/src/ownership.ts) | Resolve the personal actor independently of path IDs. Serialize changes by organization. Bind invitations and transfers to a recipient. | Managers see only their own team's history. Archived history is owner-only. Key changes and transfers invalidate workspace sessions. |
| [Events and connections](../apps/api/src/platform.ts) | Event detail is intentionally available to holders of its invitation URL. Listing and management require workspace permissions. A personal agent owner grants a specific event role. | Validate active event, owner, limits and removal status. Exchange codes against the event organization, redirect and challenge. Bind tokens to the exact connection. |
| [Qualification](../apps/api/src/app.ts) | Creation uses an integration credential. Dashboard reads and refreshes bind request ID, organization, cursor and idempotency scope. | The latest run and signed result must belong to that request. Status checks use proof of the signed result. |
| [Participant setup](../apps/api/src/participant-store.ts) | A setup token resolves a single request. Participant challenges and installation records use that request. | Proof consumption checks request, kind and expiry. Participant installations cannot confer workspace admin authority. |
| [Decision history and exports](../apps/api/src/services/agents/index.ts) | Agent ownership is personal. Owner history can include the owner's activity across several workspaces. Workspace activity uses the event organization. | Validate the agent before computing export parts, cursors and metrics. Redacted files omit resources and connection IDs. A workspace admin cannot download another owner's export. |
| [Research](../apps/api/src/platform-workflows.ts) and [job worker](../apps/api/src/platform-worker.ts) | Resolve the integration organization, exact connection, agent, resource and token. Workers recheck authority when claiming and saving. | Dashboard job metadata is scoped to the organization. Reading results requires the matching grant or personal agent ownership. Expired leases and revoked grants cannot publish a late result. |
| [Actions, MCP and receipts](../apps/api/src/services/actions/index.ts) | Proposals bind installation, organization, connection, agent and token. Only the personal agent owner can approve. | Organization detail includes its own receipt. Personal receipt lookup checks agent ownership. MCP status checks the initiating token. The worker rechecks scope before a comment and preserves uncertain outcomes for reconciliation. |
| [Qualification worker](../apps/api/src/worker.ts) and [webhooks](../apps/api/src/outbox.ts) | A run belongs to one request. The worker constructs the signed envelope and destination from that request. | Outbox run and request must match. Claim and completion use a lease. Archived workspaces stop delivery. An already transmitted request cannot be recalled. |
| [Shared storage](../apps/api/migrations/0016_tenant_boundaries.sql) | Composite foreign keys bind consent, qualification, deliveries, jobs, decisions, actions and agents. Triggers validate workspace assignment and prevent reassignment of existing scopes. | Migration fails on inconsistent existing rows. Preserve evidence and investigate before retrying. New mismatches are rejected within the transaction. |

## Automated checks

The [concurrency test](../apps/api/test/tenant-isolation.test.ts) uses an isolated local schema and a temporary login with the actual local grants. Two owners, an admin of both workspaces and an unrelated account make concurrent requests. Both tenants use identical idempotency keys. Assertions cover allowed reads, wrong-workspace IDs and tokens, foreign cursors, unauthorized mutations, receipt visibility, redacted exports and rejected database writes. The login and schema are removed after the test.

Run `pnpm test` with `TEST_DATABASE_URL` pointing to disposable loopback PostgreSQL 17 with schema and role creation privileges. Without a local test database the restricted login test skips. The [privilege suite](../apps/api/test/privileges.test.ts) also checks the hosted grant script in isolation. [Workflow tests](../apps/api/test/platform-workflows.test.ts), [action tests](../apps/api/test/actions.test.ts) and [qualification tests](../apps/api/test/api.test.ts) cover revocation, mocked dispatch, retries and signed deliveries.

The append-only guarantee concerns updates and deletes of existing decisions, receipts, transitions, agent audit and team history. The runtime can insert evidence and update operational state. Direct database credentials remain privileged. This test does not certify hostile SQL isolation or live provider isolation. Migration 0017 scopes active GitHub installations to workspaces. Live provider isolation remains open.

## Local compatibility rehearsal

Retain the schema 15 image before rebuilding. The [drill](../scripts/tenant-drill.mjs) accepts a previous image tag and a candidate tag. With both present locally, run `node scripts/tenant-drill.mjs onleash-owner:rollback-0015-f75e8cf6 onleash-owner:local`. The pinned PostgreSQL image must be available to Docker. These tags are local artifacts.

1. Build a temporary compatibility reader using the previous image's API with the candidate's database module, retention options and migration files. The fixture compares the image's ordered checksums to the SQL files in this checkout before seeding. Rebuild the candidate if the ledgers differ.
2. Start disposable PostgreSQL with no external network or published port. The [fixture](../scripts/tenant-drill-fixture.mjs) runs on that container's loopback. It ignores the owner's database and provider credentials. No worker processes or providers are started.
3. Seed versions 11 and 15 separately. Hash the owners, agents, grants, decisions, queued research, approved work, attempts, transitions, receipts and pending deliveries. Apply every remaining migration bundled with the candidate and replay migration startup.
4. Verify candidate reads. Require the unmodified previous API to fail readiness. Switch to the compatible reader, verify owner membership, connections and receipt reads, then return to the candidate. Compare stored state after every phase. The reader can update rate counters only.
5. Remove the temporary databases and compatibility image. Keep a separately tested application artifact for a real release. This exercise does not restore a live database, downgrade the ledger, test worker resumption or clear the hosted rollback gate.

### Ledger 0041 rehearsal

On 24 December 2026 the drill at da6220c passed both populated upgrades against the image built from eeefbc7, whose tree matched main at def76fa. The candidate and compatible reader returned matching data. The previous image failed readiness as expected. Pending deliveries inherited null retry and completion fields. A separate run rejected a stale ledger 0038 candidate before seeding.
