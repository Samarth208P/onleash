# Onleash production roadmap

[Task tracker](TRACKER.md) · [Release gates](RELEASE-CHECKLIST.md) · [Decision log and limits](DECISIONS.md)

**First release** — A new customer signs up for free, creates a workspace, invites teammates, connects GitHub, pairs an agent, approves an exact comment, verifies the result and revokes access. A second organization can do the same on the same deployment without sharing data or authority.

The [owner preview](owner-preview.md) is the starting build. Existing profiles, decisions, receipts and exports provide a foundation. The [production review](production-readiness-2026-12-18.md) identifies gaps. Earlier hosted demos and Sepolia evidence do not certify this release.

## Delivery sequence

Effort estimates are engineering days for one engineer. They exclude external reviews, access delays and idle time waiting for observations. The 58–102 day range is a planning estimate. Track dependencies by task ID. Start independent work such as environment setup, retention policy and test fixtures early. Each milestone includes tests and documentation.

| Milestone | Days | Tracker groups | Demonstrable exit |
| --- | ---: | --- | --- |
| M0 · Reproducible baseline | 2–4 | BASE | A new checkout builds, starts, tests and shuts down on the documented versions. |
| M1 · Tenant foundation | 7–12 | ORG | Two isolated organizations share an actor with different permissions. Legacy ownership survives upgrade. |
| M2 · Teams and identity | 6–10 | ORG, AUTH | Invite, switch, remove, recover and transfer without orphaned teams or retained access. |
| M3 · GitHub installations | 6–10 | GH | Independent installations and selected repositories enforce separate grants. |
| M4 · Execution | 5–9 | WORK | Queue pressure, crash and uncertain provider responses produce no duplicate writes in trials. |
| M5 · Owner control | 4–7 | AGENT | Only the agent owner decides. Revocation and historical verification survive key changes. |
| M6 · Data protection | 5–9 | SEC | Isolation, retention, deletion, credential custody and incident procedures have evidence. |
| M7 · Operations | 5–9 | OPS | Staging recovers from outage, restore and rollback. Begin seven-day metering once counters are active. |
| M8 · Free signup | 4–7 | SAAS | Self-service users create workspaces within atomic usage limits. |
| M9 · Usability | 5–9 | UX | Owners complete the critical journey across device sizes and assistive technology. |
| M10 · Developer experience | 4–7 | DATA, INT | Independent receiver verifies evidence and denied follow-up access. |
| M11 · Public release | 5–9 | QA | All mandatory gates pass on the candidate. Canary succeeds before general signup. |
| Later · Optional capabilities | Separate | FUT | Validate demand and approval for each expansion independently. |

### First ten handoffs

1. BASE-001 established the tracker, linked audits and acceptance tasks.
2. BASE-002 verifies formatting in a fresh LF checkout. Avoid rewriting unrelated working files.
3. BASE-003 through BASE-006 establish PostgreSQL 17, frozen builds, database tests and Docker evidence.
4. ORG-004 and ORG-018 start with failing role and tenant fixtures using the [permission matrix](DECISIONS.md). Close only after implementation.
5. ORG-001 introduces memberships. Prove one actor can join two workspaces.
6. ORG-002 backfills legacy owners and reconciles records. ORG-003 removes the application-level one-workspace guard.
7. ORG-005 defines the permission checks shared by sessions and protected resources.
8. ORG-006 issues actor-aware sessions. Reject actorless human sessions and require sign-in again.
9. ORG-007 adds creation and switching. Discard stale responses on a switch.
10. ORG-008 and ORG-009 add invitations. Follow with removal, last-owner protection, ownership transfer and session invalidation.

## Implementation contracts

### Membership and migration

Start with [migration 0004](../apps/api/migrations/0004_connected_workflows.sql), the existing [organization workflows](../apps/api/src/platform-workflows.ts) and [session checks](../apps/api/src/app.ts). The old mapping has one primary key per owner and a unique organization ID. The current dashboard session identifies only the organization. Both assumptions must change together.

- Use the next free migration after 0011. Add memberships keyed by organization and stable account subject, role, invitation records and append-only organization events. Backfill from existing ownership and preserve owner subjects, agent UUIDs, grants, jobs, receipt references and usage. Keep unowned, service-provisioned organizations unclaimed until independently verified.
- Before cutover compare owner counts, missing references, duplicate memberships and a sample of historical receipts. Rehearse twice on disposable copies. Keep the legacy mapping available during validation. Stop incompatible writers during cutover. Once multiple memberships exist, roll back only to a build that understands them.
- Extend organization listing and creation under `/v1/platform/organizations`. Return the actor's role with each membership. Add organization-scoped members, invitations, transfer, installation, audit and usage resources. Keep existing owner consent, token exchange and status clients compatible. Update shared schemas, examples and API fixtures.
- Derive the actor from authentication. Check membership and permissions against the requested workspace on every protected operation. Use scoped service credentials for machine routes. Route actions through the authorized connection, never a client-selected installation. Race removal, transfer and last-owner changes inside transactions.
- Issue a short-lived, single-use invitation bound to the workspace, role and intended identity. Store a digest. A manually shared link supports validation without paid email. Require authenticated acceptance and atomically consume the invitation. Never infer account ownership from email alone.

### Approval and execution

1. Resolve an active workspace installation and authorized repository. Bind the app, installation, agent, connection, exact resource, policy version, content and expiry to the immutable proposal. Preserve connection-scoped idempotency.
2. Permit scoped reads. Require an agent-owner decision for every comment. Editing creates a fresh proposal. Organization policy can restrict an operation at any point before dispatch.
3. Claim eligible work under a lease and reserve connection and workspace quotas atomically. Separate expired cleanup from fresh work. Within a bounded batch, alternate eligible tenants and prioritize imminent deadlines within each tenant. Persist provider backoff by installation.
4. Immediately before dispatch recheck owner authority, grant, installation, policy, lease and expiry. If authorization is unavailable, stop. A committed external write cannot be undone by revocation.
5. Verify the exact provider response and read back the receipt. After uncertain publication allow read-back only. Preserve original evidence and append a reviewer, timestamp, evidence reference and disposition through an owner-scoped review resource. Keep inconclusive outcomes open. A review never resubmits a comment.

**First worker regression** — Insert 60 expired pending rows and a fresh approved action in the same fixture. Under the existing five-second polling interval, 60 single-row claims can occupy the full five-minute window. Verify timely execution, one quota charge and one effect. Repeat with two tenants, throttling, dropped wake, a dead worker and a second claimant. Measure approval-to-claim separately from owner deliberation.

### Experience and evidence

Keep Home, Agents, Approvals, Activity and Settings focused on everyday owner tasks. Show the active workspace and exact authority at each decision. Separate the sample demo, developer setup and legacy evidence. Show distinct pending, expired, denied, verified and unresolved states. Give owners a route from a decision to its receipt and revocation controls.

Test with five owners using an existing assistant. At least four must connect in under three minutes and complete the approved workflow in under five minutes from the start, without coaching. Record difficulty finding receipts, understanding permissions and revoking access. Fix observed problems and repeat. Retain aggregate measurements without prompts or raw repository content.

### Operations and rollout

- Start staging with synthetic accounts and provider fixtures. Introduce two isolated installations and authorized read-only activity before the approved fixture write. Keep public signup disabled until the release candidate passes.
- Separate web, API, worker, managed runtime and migration credentials. Measure completed work, queue age, provider failures, throughput, quota headroom and remaining approval lifetime. Test a stopped worker while HTTP stays healthy.
- Agree recovery time and data-loss targets before the restore. Restore database, credential material and restricted grants separately. Freeze dispatch until outstanding attempts reconcile. Retain the previous compatible release and immutable records.
- Run seven days of capacity measurements, including bursts and delayed providers. Compare live ceilings with the [starting limits](DECISIONS.md). Flag paid gaps. Open free registration at launch without a customer invitation requirement.
- If a release breaches isolation, produces duplicate effects or allows a new action after revocation, halt dispatch, restrict registration, retain records, notify the assigned operator and use the [rollback checklist](RELEASE-CHECKLIST.md).

## After launch

Prioritize repeated customer needs. Consider additional integrations, team agents, remote MCP, custom roles, analytics, SSO and billing separately. The [chain workflow](chain-integration.md) has its own custody, explicit publication consent, recovery, testnet and independent review requirements. No production financial authorization follows from a successful SaaS launch.
