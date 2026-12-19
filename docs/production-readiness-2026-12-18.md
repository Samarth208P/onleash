# Onleash production readiness · 18 December 2026

**Keep the owner platform in preview.** The next milestone is a hosted, invitation-only pilot for one organization and one GitHub App installation. Start with reads. Enable comments only after the team has demonstrated delivery, revocation and recovery in a designated test repository.

This assessment covers commit `2557b9a` and the working tree, including the existing homepage edit. It follows the [earlier audit and remediation log](project-audit-2026-12-18.md). The [owner preview](owner-preview.md) is the release candidate. The historical hosted portal and Sepolia demonstrations cover different workflows. Payments, mainnet operations and unrestricted multi-organization access are outside this recommendation.

## Before inviting owners

| Order and owner | Finding | What must pass |
| --- | --- | --- |
| 1 · Platform | The [hosted handler](../apps/api/src/hosted.ts) serves HTTP only. The [Netlify prototype](../apps/api/src/netlify.ts) limits each drain to five rounds and relies on a [15-minute fallback](../netlify/functions/recover.mjs). [Proposals](../apps/api/src/services/actions/index.ts) expire at most five minutes after submission. A missed wake can consume the entire window. | Deploy a restricted API plus a supervised [durable worker](../apps/api/src/worker-main.ts) in isolated staging. Record the release SHA, database migration version and rollback target. Suppress a wake and restart the worker during a lease. Demonstrate recovery before expiry for eligible work, safe expiry for late work and zero duplicate publication. |
| 2 · Platform and data | [Readiness](../apps/api/src/app.ts) and the worker heartbeat check the ledger. Neither proves that the action queue advances. The [queue report](../scripts/queue-status.sql) uses creation time for approved work, so owner deliberation counts as worker delay. | Alert on stalled progress, expiring work, expired leases, manual review and dead webhooks. Measure approval-to-claim from the approval transition and remaining lifetime separately. Stop dispatch while keeping the API healthy and verify the on-call contact receives an alert within a proposed 60 seconds. |
| 3 · Data and operations | The [local recovery drill](local-operations.md) excludes signing material, runtime seeds, roles and external credentials. [Hosted grant evidence](supabase-setup.md) predates the current migration set. Tenant separation depends on API checks. | Restore an isolated staging copy with workers stopped. Reapply restricted grants through migration 0011, test two owners and organizations for isolation, verify an old receipt and confirm new signing works. Reconcile outstanding attempts before resuming. Record recovery time and data loss against agreed targets, then exercise rollback. |
| 4 · Product and engineering | The [README](../README.md) links to the earlier hosted experience. The [action binding](../apps/api/src/services/actions/github.ts) supports one organization and installation. The [browser suite](../tests/e2e/owner.spec.ts) covers exports. Other owner checks exist outside that suite. | Give invitees one accurate entry point with explicit demo and live labels. Enforce pilot membership on the server. Rehearse actual callback origins, passkey recovery, sign-out, pairing, a permitted read, denial after revocation and a different owner's denied access. Add the repeatable path to CI with a controlled provider fixture. |

## Before enabling GitHub comments

1. **Prove delivery under load.** The [worker](../apps/api/src/worker-main.ts) polls every five seconds, and the [scheduler](../apps/api/src/background.ts) runs one task at a time per queue per process. The [claim query](../apps/api/src/services/actions/index.ts) handles one action per call and orders expired pending work alongside approvals by creation time. A single idle worker starts at most 12 action claims per minute. Sixty older expired proposals can consume the entire five-minute window even before provider latency. This is a calculation, not a measured incident.
   - Separate expiry cleanup from dispatch and drain available work in bounded batches. Coordinate installation-wide rate limits and provider backoff. Measure the effect before adding parallelism.
   - Seed 60 expired proposals, then approve one fresh comment. Repeat with multiple connections, provider throttling and worker restarts. Record queue age, approval-to-claim percentiles, expiry counts and provider writes. Require no backlog-induced expiry at the agreed pilot load.
2. **Close the manual review loop.** The [worker](../apps/api/src/services/actions/index.ts) moves inconclusive outcomes to `manual_review`. The [interface](../apps/web/src/features/agents/review.tsx) displays a warning and the [metrics](../apps/api/src/services/agents/index.ts) count unresolved cases. I found no recorded disposition path. The [runbook](worker-operations.md) says 100 comments while the [adapter](../apps/api/src/services/actions/github.ts) checks up to ten pages of 100 within its deadline.
   - Add a review queue with an assigned reviewer, evidence link, timestamp and append-only disposition. Preserve the original uncertain outcome. Keep inconclusive cases open. Never redispatch as a side effect of review.
   - With permission for a fixture repository, verify one approved comment by app, issue, exact marked body and provider ID. Simulate a lost response, ambiguous matches and a crash. Require one publication at most, a verified receipt or an open review, and an auditable resolution that clears the alert.
3. **Exercise decisions across browsers.** Race approve and reject in separate sessions. Pause or revoke before dispatch, let a proposal expire while open and retry the same request after a lost response. Confirm one decision wins, blocked writes stay blocked and the owner can find the receipt. Keep live provider smoke tests separate from repeatable browser fixtures.

## Before public registration

- **Data lifecycle.** [Proposals](../apps/api/migrations/0007_actions.sql) preserve comment bodies, including rejected drafts. [Scheduled cleanup](../apps/api/src/database.ts) handles temporary credentials and rate buckets. Define retention by data type, separate disposable content from durable evidence, and test account deletion and backup expiry. Publish the policy and a support contact before collecting pilot data.
- **Customer validation.** Observe five owners completing setup, approval, receipt lookup and revocation without coaching. Record completion, time and errors. Check keyboard, screen reader and mobile flows. Have an independent integrator verify receipt evidence and denial after revocation. Document SDK installation, versioning and support.
- **Scale and cost.** Measure the full workflow at expected peak traffic, including provider limits, database connections, webhook delivery and storage growth. Set usage caps and alerts from those measurements. Require isolated installation mappings and cross-organization tests before adding a second GitHub customer to a shared deployment.
- **Release evidence.** Attach CI results, staging URLs, deployment revision, alert and recovery drill results, responsible contacts and known exceptions to the release record. Keep the prior deployment available until the new worker has processed a complete canary workflow.

## Verification performed

| Check | Result |
| --- | --- |
| Production and full dependency audits | Both reported no known vulnerabilities at review time. |
| Workspace build, type checking, lint, documentation links | Passed. Link check ran separately after the formatting failure. |
| Default test run | Passed the preliminary Node suites and 337 Vitest cases. Skipped 93 without a database URL. |
| Database-enabled API and portal run | 241 passed, including coverage that was skipped above. Counts overlap. |
| Compiled API smoke, Chromium, Solidity | Smoke passed, one export browser scenario passed with a disposable database, 11 contract tests passed. |
| Local quality gate | `pnpm check` failed at Prettier on 230 files. An in-memory LF-normalized check of 310 tracked, supported files found no formatting failures. Recheck from a fresh LF checkout before release. Avoid a bulk formatting commit. |

Docker was unavailable. The database, smoke and browser checks used isolated PostgreSQL 19 instances on loopback. CI targets PostgreSQL 17. Repeat the release run on that version and exercise the Docker owner and restore drills. No deployed service, private environment configuration, live OAuth callback, GitHub publication, hosted restore or production capacity was verified. This was a targeted engineering review.
