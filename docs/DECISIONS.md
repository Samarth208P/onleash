# Product and architecture decisions

[Tracker](TRACKER.md) · [Roadmap](ROADMAP.md) · [Release checklist](RELEASE-CHECKLIST.md)

Recorded 18 December 2026. Accepted product decisions describe the intended release. Implementation defaults can change with evidence. Document a dated replacement and link affected tasks when a decision changes.

## 30 December 2026 · Direct release from local preview

The owner retired the separate staging environment. Remove OPS-002 and OPS-003 from the launch scope. OPS-004 uses populated local PostgreSQL and restricted login tests. Use disposable local data for load, restore and rollback drills. Production requires its own credentials, explicit rollout approval, closed registration during canary checks and a compatible rollback build. Never run fault injection or synthetic load against live users. Earlier [diagnostics](retired-environment.md) are historical.

## 29 December 2026 · Registration after closure

A deleted account stays closed. A [documented operator review](account-recovery.md#reviewed-registration-after-deletion) may permit a fresh account for one eligible method. Disabled methods remain blocked. Historical access never transfers.

## Verification scope on 24 December 2026

BASE-013 separates repeatable database role checks from BASE-009. Testing role restrictions locally leaves hosted environment verification open.

SEC-017 covers local archive validation before expiry. SEC-010 still requires reliable age evidence and expiry checks for independent copies.

## Accepted product decisions

| Decision | Consequence |
| --- | --- |
| Launch free self-service SaaS for multiple organizations | No invitation or wallet required to register. Invitations control access to an existing team. Open registration at the first public release once gates pass. |
| Allow one user in multiple workspaces | Support owner, admin and member. Recheck membership on each operation, including delayed work. |
| Retain personal agent ownership | Only the agent owner can approve its external writes. Workspace administrators may narrow or revoke workspace access. |
| Start with GitHub | One installation per workspace. Separate OAuth identity from repository access. Validate two independent installations before release. |
| Validate within free tiers | No automatic upgrades or paid commitments. Flag unmet requirements and keep the affected release gate open. |
| Track work in Git | The [Markdown tracker](TRACKER.md) is authoritative. No duplicate GitHub issue queue. |
| Keep financial authority separate | The core release needs no wallet, cryptocurrency, billing or hosted model account. Future financial milestones require independent approval. |

The invitation-only customer pilot proposed in the [production audit](production-readiness-2026-12-18.md) is superseded. Local rehearsals and volunteer trials still verify safety before public signup.

## Workspace permissions

| Operation | Owner | Admin | Member |
| --- | :---: | :---: | :---: |
| View resources granted to the user | Yes | Yes | Yes |
| Connect own agents under policy | Yes | Yes | Yes |
| Approve own agent writes under a valid grant | Yes | Yes | Yes |
| Approve another person's write | No | No | No |
| Restrict access, revoke workspace grants or edit policy | Yes | Yes | No |
| Manage GitHub installation | Yes | Yes | No |
| Invite or remove ordinary members | Yes | Yes | No |
| Manage admins or transfer ownership | Yes | No | No |
| Rotate organization keys, archive or delete workspace | Yes | No | No |

Roles grant no access to another member's personal credentials. Workspace membership does not itself grant repository permission. Integration keys cannot authorize human-only decisions. Require fresh authentication for sensitive identity, ownership and key changes. Protect the final owner in the database transaction.

Ownership offers last five minutes and name one current teammate. Both the sender and recipient need a personal sign-in less than five minutes old for their respective actions. Acceptance makes the sender an ordinary member and invalidates their pending invitations, the integration key and workspace sessions. Archives are disabled, with read-only team history for the owner. No restore operation is available.

The [dashboard policy](../apps/api/src/workspace-policy.ts) lets members browse events and follow connection links. Admins and owners can also create and close events, inspect organization activity, manage qualification requests and revoke workspace grants. Existing organization keys retain their dashboard permissions. Keys and key-derived sessions cannot perform human-only actions. Team changes require a personal session. [Account-bound invitations](connected-workflows.md#invite-a-teammate) reserve seats for 24 hours. Owners and admins can approve one selected repository. The [installation guide](../apps/api/src/services/actions/README.md) covers provider verification and invalidation. The [role tests](../apps/api/test/workspace-policy.test.ts) document the full matrix.

Removing a member also revokes that account's agent connections in the workspace. The connection endpoint checks removal independently of audit retention. A new membership clears the block for future connections. Existing revoked grants remain inactive. Admin demotion preserves ordinary member access. Owners and admins can review team history, including denied role changes. Personal agent approvals remain private.

## Initial operating defaults

| Limit | Starting value | Accounting unit |
| --- | ---: | --- |
| Owned workspaces | 3 | Per account, joined and archived workspaces excluded |
| Team members | 5 | Per workspace including owners |
| Connected agents | 5 | Distinct active agents per workspace |
| GitHub installations | 1 | Active binding per workspace |
| Executed actions | 50 | Per workspace per UTC day |
| External comments | 10 | Subset of daily actions per workspace |
| Outstanding proposals | 20 | Per connection, subject to remaining grant capacity |

### Accounting rules · 19 December 2026

The [server plan](../apps/api/src/plan.ts) supplies launch values. One active GitHub installation remains the default. The owner authorized a separate [multi-installation preview](connected-workflows.md#multiple-github-installations). Migration 0046 bounds the workspace to three unique installation slots and binds each connection to a specific repository installation. A paused agent retains its seat because resuming restores access. Multiple live grants for the same agent share one seat. When all its grants are expired, closed, exhausted or revoked, a new agent can use that seat.

[Migration 0028](../apps/api/migrations/0028_execution_usage.sql) records the first dispatch of a GitHub read or comment and the first claim of a research job. It imports earlier first attempts and known job starts. Pause workers during migration, refresh grants and restart only compatible builds. Measure the backfill against synthetic local history before rollout.

Each claim and daily charge commit together. Jobs and comments compete for the same execution allowance. Comment capacity is the lower of remaining executions and remaining comments. A queued research job still uses its separate connection allowance when accepted. Each retry of an existing operation retains its original day. An exhausted daily allowance cancels new work at claim without a provider call. An operation already sent may still require reconciliation after a reset.

Owners, admins and integration principals can refresh Workspace usage to see counters, seat use and the UTC reset. Ordinary member sessions exclude these aggregates. Counts are snapshots. A pending proposal does not guarantee capacity. See [concurrency checks](../apps/api/test/plan.test.ts) and [browser role checks](../tests/e2e/owner.spec.ts).

Enforce whichever applicable limit is tighter. Reserve execution authority once at claim time. Retry and read-back for the same logical operation must not double charge. Pending requests, rejected proposals and status checks do not reserve executions. Keep counters server-side, display reset times in the UI and verify them against concurrent database fixtures. These are proposed rollout settings awaiting OPS-018 and OPS-019.

| Infrastructure allowance used | Response |
| --- | --- |
| 50% | Review projected consumption and identify the limiting resource. |
| 75% | Reduce optional work and report degraded features. |
| 90% | Temporarily limit expensive jobs and new registrations. Preserve existing access, denial, review and revocation controls. |

## Engineering defaults

Keep the existing monorepo, Next.js clients, Fastify API, PostgreSQL ledger and supervised worker. Measure capacity before adding a new queue service. Assess the existing Netlify and Supabase configuration under current terms. A supervised existing machine may serve validation when free functions cannot meet deadlines. Public availability still requires measured recovery and an assigned operator.

Do not rely on the fifteen-minute recovery schedule for five-minute proposals. Keep GitHub private signing material in the worker. Store credentials separately from activity evidence and maintain separate recovery custody.

## Decisions still requiring evidence

| Question | Task | Resolution needed |
| --- | --- | --- |
| Which hosting configuration is sustainable? | OPS-001, OPS-018 | Date the terms review and cost projection. Flag any paid gap. |
| Who handles outages and support? | OPS-017 | Name a primary and backup before release. |
| What recovery promises are feasible? | OPS-013 | On 30 December the owner requested measurements only. Decide objectives before making a service commitment. |
| Which external clients are supported? | INT-003, INT-006 | Document tested versions and independent integration evidence. |

Do not infer team assignments from draft planning documents.

## Owner preview retention · 19 December 2026

On 30 December 2026 the owner accepted [Neon’s internal recovery policy](retention.md#recovery-copy-inventory) for staging and the production candidate. Previous storage-file versions follow Neon’s 30-day policy. [Operational records, audit evidence and Onleash-managed backups](retention.md) retain their respective 14-day, 30-day and seven-day targets.

## 27 December 2026 - Independent local work

A missing hosted prerequisite can block verification without blocking isolated local implementation. Record local evidence separately and keep the task open until its prerequisites and acceptance checks pass. Repeat successful drills when code, environment or evidence requirements change. Existing approval requirements still apply.
