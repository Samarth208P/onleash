# Onleash task tracker

[Roadmap](ROADMAP.md) · [Release checklist](RELEASE-CHECKLIST.md) · [Decisions](DECISIONS.md) · [Audit reconciliation](#audit-reconciliation)

**2 January 2027 · Public preview · 184 of 219 tasks complete.** 35 remain, including 17 future options. These counts measure completion of this backlog.

| Priority | Total | Done | Open |
| --- | ---: | ---: | ---: |
| P0 · Required for launch | 186 | 170 | 16 |
| P1 · Production improvements | 16 | 14 | 2 |
| P2 · Expansion | 9 | 0 | 9 |
| P3 · Research and separate approvals | 8 | 0 | 8 |

### Work queue

**Launch scope.** The owner requested a self-review of the public web experience and waived additional testing and independent verification for this release. The work covers organization requirements, guided agent consent, per-operation authorization and revocation. The counts above preserve the original checklist. Deferred trials and reviews are still recorded as open so they cannot be mistaken for completed work.

The [organization setup](https://onleash-candidate-web.vercel.app/platform/organizations) supports guided consent and per-operation authorization. [Hosted checks](vercel-deployment.md#guided-agent-connections-on-2-january-2027) confirmed runtime signing, worker authentication and the first repository binding.

**Release path · Public workspace preview.** [Registration is open](vercel-deployment.md#public-workspace-preview-on-1-january-2027) for test data. Managed agents, research and approval-based GitHub actions are enabled. Hosted execution evidence remains incomplete. The [release checklist](RELEASE-CHECKLIST.md#operations) governs full rollout and rollback.

| Phase | Remaining launch work |
| --- | --- |
| Hosted verification | Verify isolation with an independent GitHub installation (GH-015), authenticated ingress (SEC-006) and a separate receiving product (INT-006, INT-007). |
| Publication | Confirm historical retention and independent copies before publishing the [approved policy wording](preview-policy-draft.md) (SEC-011). The [integration guide](organization-quickstart.md#pair-a-local-assistant) awaits an independent developer trial (INT-006, INT-009). |
| Evidence-dependent changes | Apply the [scaling review](capacity.md#scaling-review) to observed usage (OPS-020) and address friction reported by owners (UX-018). |
| Deferred verification and release | Complete local rehearsals, independent reviews, load and recovery drills, publication and launch approvals after implementation. The 17 expansion and research options remain separate. |

Use the generated queue for current prerequisite counts. The [owner trial guide](owner-trials.md) covers independent developer and GitHub checks and deferred phone pairing.

Run `node scripts/task-queue.mjs --candidate` for the full list of remaining launch prerequisites. The [release check](../scripts/check-release.mjs) validates totals, dependencies and completion order in CI. The [manual review](RELEASE-CHECKLIST.md#operations) still requires evidence and approval.

| Task | Evidence needed |
| --- | --- |
| OPS-018 | Record seven consecutive days of local usage and reconcile plan limits. |
| SEC-006 | Verify routing and effective ingress controls before public traffic. |
| SEC-011 | Wording approved. Confirm release providers, historical storage and independent copies before publication. |
| SEC-016 | Arrange an independent review of the tenant boundaries. |
| AUTH-011 | Independently confirm a provider suspension affecting the owner login. A repository installation event is insufficient. |
| GH-015 | Use a second dedicated GitHub installation and confirm the other workspace retains access after revocation. |
| INT-006 | Have a second developer integrate an app using only the published instructions. |

**Blocked work** — Production and provider checks require isolated services and credentials. Live writes, independent reviews, physical devices, volunteers and publication require the resources or approvals listed in each Blocked row. Search for `· Blocked ·` to see all 7. Continue unrelated work while blocked.

**Completed work** — BASE-001 through BASE-007, BASE-010 and GH-014 establish the baseline and operating instructions. ORG-001 through ORG-003 add memberships, migrate existing owners and enable three owned workspaces. ORG-004 through ORG-006 enforce dashboard permissions and recheck membership for delegated sessions. ORG-007 through ORG-010 and ORG-012 cover switching, invitations, role changes, member removal and owner protection. ORG-013 and ORG-015 revoke workspace grants on removal and expose team history to managers. AUTH-008, ORG-011, ORG-014 and ORG-016 cover fresh authentication, ownership handoff, renaming, archiving and key management. ORG-017 through ORG-020 cover the [tenant matrix, concurrent isolation and local compatibility rehearsal](tenant-isolation.md). GH-001 and GH-004 cover workspace bindings and uniqueness with mocked GitHub calls. GH-002 records setup callbacks without activation. BASE-008 and BASE-012 cover setup guidance and change review. WORK-001, WORK-002 and WORK-017 cover bounded polling and expiry cleanup. AUTH-003 and AUTH-005 through AUTH-007 cover identity retention, passkeys and session revocation. GH-003 and GH-005 through GH-009 cover installation verification, consent, changes, request budgets and dispatch checks. WORK-003 through WORK-005, WORK-009 and WORK-016 cover fair scheduling, delays and lease recovery. Live verification remains open.

### Selecting work

Each line gives the ID, priority, status and prerequisite IDs, then the task and its acceptance check. A dash means no prerequisites. IDs are permanent. A row inherits **Owner = Unassigned** and **Evidence = Pending** until assigned or verified. Append an indented owner, evidence link and date when taking a task. Keep secrets and customer content out of evidence.

1. Independent local implementation and tests can proceed in parallel. Require all prerequisites before closure or dependent live operations. Blocked indicates an additional external blocker.
2. For each independent workstream, set one task to In progress, assign an owner and write the acceptance test first. Split independent subtasks with new IDs and retain the original parent.
3. Move to Verification when the behavior exists. Record the test, revision, result and any remaining limitations. For external checks use sanitized drill records. Mark Done and check the box only when every criterion passes.
4. Update counts, queue, blockers and [release evidence](RELEASE-CHECKLIST.md) in the same change. Reopen a task if a regression invalidates its evidence. Record scope changes in [Decisions](DECISIONS.md).

## 0 · Engineering baseline

- [x] BASE-001 · P0 · Done · - — Consolidate audits and execution drafts → Tracker covers the two audits and roadmap phases 0–12. See the reconciliation below.
- [x] BASE-002 · P0 · Done · BASE-001 — Verify LF checkout → Clean LF checkout passed pnpm check before production build. See baseline evidence below.
- [x] BASE-003 · P0 · Done · BASE-001 — Reproduce PostgreSQL 17 environment → Docker 29.5.3 started the pinned CI image. PostgreSQL reported 17.12 on a temporary loopback port.
- [x] BASE-004 · P0 · Done · BASE-001 — Reproduce production build → Frozen install and pnpm build passed on the clean clone. Generated file drift is tracked in BASE-007.
- [x] BASE-005 · P0 · Done · BASE-003 — Run database-backed suites → All 430 Vitest cases, compiled smoke and Chromium export passed with PostgreSQL 17.12.
- [x] BASE-006 · P0 · Done · BASE-003 — Exercise Docker lifecycle → Five healthy services, owner browser check and restart with two agents retained. See the local drill below.
- [x] BASE-007 · P0 · Done · BASE-002 — Isolate generated framework files → Both apps run type generation before checking. Dev startup and production build leave generated declarations ignored.
- [x] BASE-008 · P0 · Done · BASE-001 — Correct conflicting setup guidance → README, app guides and runbooks identify current versus legacy routes and supported migrations.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · Reviewed [setup](local-setup.md), README, app guides and legacy deployments against route files and the bundled migration ledger. Link checks passed.
- [x] BASE-009 · P0 · Done · BASE-001 — Separate environments → Local preview and production have distinct origins, databases and secret inventories.
  - Codex · 28 December 2026 · 4bf48a9 · [Environment review](environment-boundaries.md#verified-boundaries-on-28-december-2026) verified separate domains, databases, credential inventories and project histories. Both candidate runtime probes passed and cleanup returned 404. Hosted GitHub integrations are disabled. Live registration and callbacks remain gated.
  - Codex · 27 December 2026 · ef5a0f9 · The [inventory check](environment-boundaries.md#verify-a-candidate-inventory) now matches the API and portal HTTP host rules. All 24 environment tests and the candidate declaration passed. Hosted service identities, backups and registrations remain unverified.
  - Codex · 27 December 2026 · 9f1f2fb · [Vercel review](environment-boundaries.md#production-candidate) confirmed separate database integrations but no production deployment on either API project. The local stacks both had five healthy services and ledger 0042.
  - Codex · 27 December 2026 · b4f2516 · [Boundary regression tests](../scripts/environment.test.mjs) now reject malformed DNS labels, extra trailing dots and non-public IPv4 ranges. The private candidate declarations passed. Running identities, backup isolation and provider registration still need independent confirmation.
  - Antigravity · 25 December 2026 · f4d68fe working tree · Hardened [check-environments.mjs](../scripts/check-environments.mjs) to reject `0.x`, RFC 1918 and link-local IPv4 literals as hosted HTTPS origins, with negative tests in [environment.test.mjs](../scripts/environment.test.mjs). Running services, backups and provider registrations remain open.
  - Codex · 25 December 2026 · c95389b · [Production candidate](environment-boundaries.md#production-candidate) passed inventory validation, migration rollback, replay, readiness and four unpromoted build checks. Running services, backups and provider registrations remain open. No traffic switched.
  - Codex · 24 December 2026 · def76fa · The [inventory check](environment-boundaries.md#verify-a-candidate-inventory) rejected a repeated production API and worker database reference. Actual bindings still require verification.
  - Codex · 19 December 2026 · 4190974 · [Inventory checks](environment-boundaries.md) passed with synthetic inputs. Verify actual hosted origins, databases and credential namespaces before closing.
  - Partial · Codex · 22 December 2026 · [Database rollback rehearsal](environment-boundaries.md#production-rollback-rehearsal) passed. Production runtime credentials still share one project slot.
- [x] BASE-010 · P0 · Done · BASE-001 — Document architecture and gates → [Architecture](architecture/README.md), [roadmap](ROADMAP.md) and [release gates](RELEASE-CHECKLIST.md) trace consent through dispatch, evidence and release.
- [x] BASE-011 · P1 · Done · BASE-001 — Review deprecated dependencies → Trace seven connector warnings, document upgrade path and test wallet compatibility.
  - Codex · 22 December 2026 · b9c2a15 · [Wallet dependency review](change-review.md#wallet-connector-review-on-22-december-2026) traces all seven warnings and the upgrade path. Chromium verified injected sign-in after refusal and retry. Physical pairing remains under AUTH-009.
- [x] BASE-012 · P0 · Done · BASE-001 — Set update and migration process → Assign review cadence, exception expiry, upgrade tests and rollback owner.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Change review](change-review.md) defines weekly checks, exception expiry, upgrade tests and rollback ownership.

- [x] BASE-013 · P0 · Done · BASE-001 — Automate the BASE-009 database role preflight → Reject elevated attributes, memberships and persistent object ownership before applying grants. Preserve repeat application for isolated roles.
  - Codex · 24 December 2026 · b6c65f4 · [PostgreSQL 17 fixture](../apps/api/test/privileges.test.ts) rejected 16 unsafe configurations and applied grants twice. Hosted bindings remain under BASE-009.

## 1 · Multi-tenant architecture

- [x] ORG-001 · P0 · Done · BASE-010 — Introduce workspace memberships → [Migration 0012](../apps/api/migrations/0012_workspace_memberships.sql) permits multiple workspaces, rejects duplicate pairs and validates role names.
- [x] ORG-002 · P0 · Done · ORG-001 — Backfill owners → All 14 original owners matched. Existing grants, jobs and receipts matched the encrypted backup. See the migration evidence below.
- [x] ORG-003 · P0 · Done · ORG-002 — Allow multiple workspaces → [API tests](../apps/api/test/platform-workflows.test.ts) cover four concurrent attempts, three successes and one denial. [Browser tests](../tests/e2e/owner.spec.ts) verify three creations and isolated event lists.
- [x] ORG-004 · P0 · Done · ORG-001 — Define three roles → Automated permission matrix covers owner, admin and member including denials.
- [x] ORG-005 · P0 · Done · ORG-004 — Centralize workspace authorization → All protected organization operations require an explicit permission and current membership or scoped service authority.
- [x] ORG-006 · P0 · Done · ORG-002, ORG-005 — Attribute sessions to actors → Owner session binding, sign-out cascade and membership rechecks passed. Delegated sessions reflect role changes and lose access on removal.
- [x] ORG-007 · P0 · Done · ORG-003, ORG-006 — Build workspace creation and switching → Creation and sequential switching passed in Chromium. The stale event creation unit test passed. Chromium verified a second tab switching during a delayed refresh.
- [x] ORG-008 · P0 · Done · ORG-006 — Issue invitations → Only permitted roles can create a single-use, scoped, expiring link. Persist its digest.
- [x] ORG-009 · P0 · Done · ORG-008 — Accept and cancel invitations → Expired, cancelled, mismatched and replayed invitations cannot create memberships.
- [x] ORG-010 · P0 · Done · ORG-009, ORG-012 — Change roles and remove members → Admin cannot change owners or admins. Record successful and denied transitions.
- [x] ORG-011 · P0 · Done · ORG-012, AUTH-008 — Transfer ownership → Fresh proof and explicit acceptance atomically preserve at least one owner.
- [x] ORG-012 · P0 · Done · ORG-005 — Protect the last owner → Owner changes are forbidden on team routes. Concurrent self-removal, demotion and admin removal requests leave the owner in place.
- [x] ORG-013 · P0 · Done · ORG-006, ORG-010 — Revoke member access promptly → Removed member loses session and workspace-derived authority on the next request and dispatch.
- [x] ORG-014 · P0 · Done · ORG-007, ORG-013 — Edit and archive workspaces → Archive stops new grants and dispatch while preserving permitted history.
- [x] ORG-015 · P0 · Done · ORG-006 — Record workspace audit history → Show actor, operation, target, timestamp and outcome only within the authorized workspace.
- [x] ORG-016 · P0 · Done · ORG-006, AUTH-008 — Rotate and revoke integration keys → Only owners rotate keys. Old keys fail and new keys are disclosed once.
- [x] ORG-017 · P0 · Done · ORG-005, ORG-006 — Inventory all tenant boundaries → Review API, session, queues, webhook, export and receipt queries against a tenant matrix.
- [x] ORG-018 · P0 · Done · ORG-017 — Automate isolation checks → Shared user and unrelated accounts see only permitted records across two organizations.
- [x] ORG-019 · P0 · Done · ORG-002, BASE-003 — Rehearse upgrade and rollback → Old data reconciles, compatible rollback reads work and dispatch stays stopped during the drill.
- [x] ORG-020 · P0 · Done · ORG-018, ORG-019 — Verify concurrent isolation → Concurrent API requests under the restricted login stay scoped. Existing receipt and journal updates and deletes are denied. Direct SQL remains backend-only.

## 2 · Authentication and account lifecycle

- [x] AUTH-001 · P0 · Done · BASE-009 — Exercise self-service GitHub sign-in → First and returning login land in the same account without a wallet.
  - Codex · 28 December 2026 · 332be96 · [Live localhost OAuth](RELEASE-CHECKLIST.md#github-sign-in-and-workspace-checks) completed twice with one GitHub identity, one account and no wallet. Hosted callbacks remain under AUTH-002.
- [x] AUTH-002 · P0 · Done · BASE-009 — Verify callback configuration → Registered origins complete login, mismatched redirects and stale state fail.
  - Codex · 2 January 2027 · [Integration evidence](vercel-deployment.md#guided-agent-connections-on-2-january-2027) · The owner signed in and created a workspace. A mismatched redirect was rejected and callback replay failed.
  - 1 January 2027 · The owner reported the closed-registration outcome after GitHub consent. [Public preview checks](vercel-deployment.md#public-workspace-preview-on-1-january-2027) then verified registration enabled, cancellation and replay protection. Confirm session creation separately.
  - 1 January 2027 · [GitHub login rollout](vercel-deployment.md#github-login-rollout-on-1-january-2027) verified the exact hosted authorization redirect, cancellation and rejected replay. Owner sign-in remains open.
  - Codex · 1 January 2027 · [Candidate update](vercel-deployment.md#closed-candidate-update-on-1-january-2027) verified the unavailable state in Chromium. Configured sign-in and recovery passed locally with simulated GitHub OAuth.
  - 31 December 2026 · [Closed deployment](vercel-deployment.md#closed-public-candidate-on-31-december-2026) · Three incomplete callbacks redirected safely. Successful GitHub authorization still needs credentials and consent.
  - 31 December 2026 · Sign-in and installation now share [exact origin validation](../apps/api/src/github-origin.ts). [Tests](../apps/api/test/config.test.ts) cover remote HTTP, credentials, paths, queries and fragments.
  - 31 December 2026 · [Candidate login](environment-boundaries.md#candidate-checks-on-31-december-2026) registered with the exact OAuth callback. Credential configuration and live tests remain open.
  - 30 December 2026 · Both [GitHub registrations](environment-boundaries.md#candidate-upgrade-through-0046) still use the historical origin. Candidate login remains unverified.
  - Codex · 30 December 2026 · [Local callback checks](RELEASE-CHECKLIST.md#github-sign-in-and-workspace-checks) verified the configured participant return origin and rejected conflicting callback parameters. Registered hosted redirects still need testing.
- [x] AUTH-003 · P0 · Done · ORG-002 — Rehearse identity linking → Existing wallet owner retains two grants, history and agents after proving both identities.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Account tests](../apps/api/test/accounts.test.ts) preserved two grants, agent and activity after wallet proof and mocked GitHub OAuth.
- [x] AUTH-004 · P0 · Done · AUTH-008 — Recover lost credentials → Require an enrolled recovery proof, suspend unprovable claims and audit recovery.
  - Codex · 19 December 2026 · 2e55d3e · [Recovery](account-recovery.md) requires a separate fresh proof and records suspended and completed claims.
- [x] AUTH-005 · P0 · Done · AUTH-008 — Exercise passkey lifecycle → Enroll, authenticate, remove and recover while retaining a valid method.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Chromium virtual authenticator](../tests/e2e/passkeys.spec.ts) covered enrollment, sign-in, replay denial, removal and wallet recovery. Physical devices remain open.
- [x] AUTH-006 · P0 · Done · ORG-006 — Improve session management → List active devices and times, identify current session and revoke another device.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Account tests](../apps/api/test/accounts.test.ts) covered estimated device labels, current session and targeted revocation including derived sessions.
- [x] AUTH-007 · P0 · Done · AUTH-006 — Sign out everywhere → Every prior owner and derived dashboard session fails on next use.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Account and session tests](../apps/web/test/account-security.test.ts) and [API tests](../apps/api/test/accounts.test.ts) covered global sign-out, other accounts and dashboard invalidation.
- [x] AUTH-008 · P0 · Done · BASE-010 — Enforce fresh proof → Sensitive identity, key and ownership changes require authentication within five minutes.
- [ ] AUTH-009 · P1 · Blocked · AUTH-003 — Test mobile QR pairing before restoring it → Record mobile pairing, rejection and retry on real devices. Requires devices.
  - 30 December 2026 · Excluded QR pairing from the launch build. Browser wallets remain available. Re-enable pairing only after this trial passes.
  - Codex · 29 December 2026 · The first local trial stopped after two sign-outs. No failed verification reached the API. With the [trial runner](../apps/web/test/phone-trial.mjs) kept running across sign-outs, the tester confirmed phone pairing and two successful sign-ins. The API recorded one account, one identity and session counts of 1 → 0 → 1. Rejection, retry and explicit re-pairing after disconnect remain unconfirmed on the phone.
- [x] AUTH-010 · P0 · Done · ORG-011, SEC-009 — Export and delete an account → Verify portable data, handle last ownership and invalidate all credentials on deletion.
  - Codex · 22 December 2026 · 7fe1bab · [Account lifecycle](account-recovery.md#export-and-delete-an-account) covers private profile export, last-owner protection, concurrent deletion and invalidation of sessions, grants and linked methods. Historical references and backup expiry remain under SEC-010.
  - Codex · 22 December 2026 · fae3616 · [Credential checks](account-recovery.md#export-and-delete-an-account) confirmed a retained passkey cannot sign back in and an unredeemed handoff code disappears. Suppression review and backup expiry remain open.
  - Codex · 22 December 2026 · bc7fada · [Concurrent revocation](account-recovery.md#revocation-during-issuance) prevented owner, handoff and MCP credential issuance.
  - Codex · 22 December 2026 · 89eff2a · [Closure and replay checks](account-recovery.md#closure-and-replay-checks) passed. SEC-010 tracks remaining retention and backup expiry.
- [ ] AUTH-011 · P0 · Verification · AUTH-004 — Handle provider loss → Provider suspension or unlinking blocks affected access and offers verified recovery.
  - [Reviewed registration](account-recovery.md#reviewed-registration-after-deletion) is implemented in migration 0043. Fresh accounts inherit no access. Independent provider confirmation remains open.
  - Codex · 29 December 2026 · 520ffb9 · [Suspension checks](../apps/api/test/recovery.test.ts) reproduced a suspension on an incompatible ledger. The corrected command refused it without creating a restriction or ending the session. Independent confirmation of a live provider case remains outstanding.
  - Codex · 27 December 2026 · 9080199 · [Recovery tests](../apps/api/test/recovery.test.ts) rejected mismatched suspension cases and pending GitHub sign-in and link callbacks after suspension. Exact retries preserved the recovered session. All 23 database checks and both browser journeys passed with simulated provider responses. Trusted live confirmation remains open.
  - Codex · 25 December 2026 · e998d36 · [Chromium recovery](account-recovery.md#browser-recovery-after-suspension) verified session removal, a refused GitHub retry and return to the same account through an enrolled wallet. The provider was simulated. A trusted live confirmation remains open.
  - Codex · 19 December 2026 · 2e55d3e · [Account controls](account-recovery.md) disable a lost sign-in with alternate proof. Provider-initiated revocation still needs a trusted signal.
  - Codex · 22 December 2026 · 05967f3 · [Operator suspension](account-recovery.md#confirmed-provider-suspension) passed account scope, revocation, alternate recovery, last-passkey and replay checks. Live provider confirmation remains outstanding.
- [x] AUTH-012 · P0 · Done · BASE-009 — Limit registration and login traffic → Bound per-source and per-account requests without locking out unrelated workspaces.
  - Codex · 30 December 2026 · Working tree based on 6f52f4d · [Hosted sign-in limits](RELEASE-CHECKLIST.md#hosted-sign-in-limits) passed with two distinct sources and separate workspaces. Source and account limits returned 429 while the second owner retained access. Both trials rolled back.
  - Codex · 29 December 2026 · da1243e · [Source and account tests](../apps/api/test/platform.test.ts) passed behind a simulated web server. Request 121 now returns 429 across direct and relayed calls from one source. The other source retained access.
  - Codex, 27 December 2026, c4ba78e. [Local limits](account-recovery.md#sign-in-limits) passed. After BASE-009 verify trusted source addresses and isolation through hosted ingress.
- [x] AUTH-013 · P0 · Done · AUTH-004, ORG-018 — Prove recovery isolation → No recovery case changes another user's agents or elevates workspace permissions.
  - Codex · 19 December 2026 · 2e55d3e · [Concurrent recovery](../apps/api/test/recovery.test.ts) preserved both tenants’ agents and memberships and ended only the recovered owner’s sessions.

## 3 · GitHub installations

- [x] GH-001 · P0 · Done · ORG-005 — Store workspace installation bindings → Resolve from the authorized connection in API, MCP and worker. Remove global tenant selection.
  - Codex · 19 December 2026 · Local working tree based on 2557b9a · [Two-workspace API and MCP test](../apps/api/test/platform-workflows.test.ts) passed with mocked token requests and stale dispatch cancellation.
- [x] GH-002 · P0 · Done · GH-001, ORG-006 — Add installation setup and callback → Owner or admin initiates setup with expiring state bound to actor and workspace.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [API](../apps/api/test/github-setup.test.ts) and [web](../apps/web/test/github-setup.test.ts) tests passed for setup, replay, expiry, membership and redirects. Callback alone grants no access.
- [x] GH-003 · P0 · Done · GH-002 — Verify installation control → Confirm app, provider account and install authorization server-side before activation.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Verification cases](../apps/api/test/github-verification.test.ts) check app, GitHub account, personal owner or active organization admin with a simulated provider.
- [x] GH-004 · P0 · Done · GH-001 — Enforce binding uniqueness → Concurrent requests cannot share an active installation or attach two to one workspace.
  - Codex · 19 December 2026 · Local working tree based on 2557b9a · [Migration 0017](../apps/api/migrations/0017_github_bindings.sql) and [concurrent inserts](../apps/api/test/platform-workflows.test.ts) passed on PostgreSQL 17.
- [x] GH-005 · P0 · Done · GH-003, GH-004 — Select repositories and permissions → Consent identifies selected repository, allowed reads and optional issue comments.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Consent](../apps/web/src/app/platform/github/consent.tsx) and [setup tests](../apps/api/test/github-setup.test.ts) restrict activation to one verified repository and approved operations.
- [x] GH-006 · P0 · Done · GH-005 — Handle installation changes → Verified changes to suspension, removal or permissions invalidate incompatible work.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Signed delivery tests](../apps/api/test/github-setup.test.ts) cover suspension, deletion, permission changes and duplicate delivery after reconnect.
- [x] GH-007 · P0 · Done · GH-004 — Track installation budgets → Limit requests independently per installation and honor provider backoff across workers.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Budget tests](../apps/api/test/actions.test.ts) covered independent request windows, exhaustion and shared provider delays. Initial 60 requests per minute needs capacity measurement.
- [x] GH-008 · P0 · Done · GH-005, GH-006 — Revalidate at dispatch → Recheck binding, scope, policy and access before publishing. Stale binding cannot dispatch.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Pre-publication checks](../apps/api/test/platform-workflows.test.ts) reject rebinding, changed policy, removal, pause and revocation during simulated provider calls.
- [x] GH-009 · P0 · Done · GH-006 — Handle repository lifecycle → Rename, transfer, archival and removal require revalidation before further writes.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Lifecycle tests](../apps/api/test/github-setup.test.ts) and [adapter cases](../apps/api/test/actions.test.ts) cover transfer, rename, archival, removal, disabled repositories and repository ID changes.
- [x] GH-010 · P0 · Done · GH-008 — Exercise authorized reads → Selected repo and issue succeed while unselected targets and disallowed operations fail.
  - Codex · 22 December 2026 · ff624d1 · [Live fixture](local-operations.md#isolated-github-and-mcp-read-trial). Verified selected repository and issue receipts, denied an unselected repository and comment.
- [x] GH-011 · P0 · Done · GH-010, WORK-018, OPS-005 — Publish one fixture comment → Requires explicit repository write approval. Retain provider ID and sanitized evidence.
  - Codex · 2 January 2027 · [Integration evidence](vercel-deployment.md#guided-agent-connections-on-2-january-2027) · The approved fixture publication already has a provider ID. Hosted integration prerequisites are complete.
  - Codex · 1 January 2027 · [Approved local fixture](local-operations.md#single-approved-comment-on-1-january-2027) · GitHub accepted comment 8274257099 once. Authorization is exhausted. Await OPS-005 before closure.
- [x] GH-012 · P0 · Done · GH-011 — Confirm signed-off content → Compare exact marked body, issue, app, comment ID and stored receipt with provider.
  - Codex · 2 January 2027 · [Integration evidence](vercel-deployment.md#guided-agent-connections-on-2-january-2027) · The original provider readback matched the signed-off content and receipt.
  - Codex · 1 January 2027 · [Approved local fixture](local-operations.md#single-approved-comment-on-1-january-2027) · The exact marked body, issue, app and receipt matched independent live readback. Await GH-011.
  - Codex · 29 December 2026 · [SDK comparisons](../packages/sdk/test/sdk.test.ts) reject mismatched action, connection, digest, issue, app, text, marker and comment ID. A real approved fixture publication and independent provider read remain outstanding.
- [x] GH-013 · P0 · Done · GH-012, WORK-012 — Rehearse lost responses → Read back a unique match, keep ambiguity in review and count exactly one publication.
  - Codex · 2 January 2027 · [Integration evidence](vercel-deployment.md#guided-agent-connections-on-2-january-2027) · The lost response trial recovered the single approved comment. No second write was made.
  - Codex · 1 January 2027 · [Approved local fixture](local-operations.md#single-approved-comment-on-1-january-2027) · A lost acknowledgement recovered through readback. One charge, one receipt and one publication. Await GH-012.
  - Codex · 29 December 2026 · 48168b0 · [Worker crash tests](../apps/api/test/actions.test.ts) verified one simulated publication with one match. Two matching IDs on separate pages kept the action in review with one charge, one publication and no receipt. Neither recovery reposted. Live fixture evidence remains open.
- [x] GH-014 · P0 · Done · BASE-001 — Correct recovery guide → [Runbook](worker-operations.md) agrees with the [adapter](../apps/api/src/services/actions/github.ts) on pagination, deadline, ambiguity and no repost.
- [ ] GH-015 · P0 · Verification · GH-008, ORG-018 — Verify independent installations → Two workspaces use different repositories. Revoking one leaves the other intact.
  - 30 December 2026 · The [live single-installation read](RELEASE-CHECKLIST.md#restricted-role-checks-on-30-december-2026) passed on disposable PostgreSQL. No comment was posted.
  - 30 December 2026 · The owner confirmed that no second dedicated installation is available. Keep the personal fixture isolated.
  - 30 December 2026 · The [PostgreSQL installation trial](../apps/api/test/github-installations.test.ts) exercises three simulated installations across two workspaces. It covers owner disconnect, replacement, duplicate provider removal events and continued dispatch to unaffected repositories. Live verification remains open.
  - Codex · 27 December 2026 · 03fb2a6 · [Local binding check](local-operations.md#installation-removal-rehearsal) reached the single GitHub fixture but found no binding in the owner stack. The earlier read used disposable PostgreSQL. Leave local access unchanged and use a separate test app for the two-installation trial.
  - Codex · 27 December 2026 · b4f2516 · The live read-only fixture passed with one selected installation and one private repository. The two-installation simulation passed on PostgreSQL 17. A second live installation remains unavailable.
  - Codex · 25 December 2026 · 19a2b68 · [Signed removal rehearsal](local-operations.md#installation-removal-rehearsal) cancelled queued work without dispatch or charge. The second workspace retained access. The live fixture still has one installation.
  - Codex · 22 December 2026 · [Two installation simulation](../apps/api/test/github-installations.test.ts) passed. The dedicated live fixture has one installation. A second independent installation is still required.

## 4 · Reliable execution and recovery

- [x] WORK-001 · P0 · Done · BASE-001 — Separate expiry cleanup → Expired pending rows are cleaned in bounded batches outside the dispatch claim path.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Action tests](../apps/api/test/actions.test.ts) drained 50 then 10 expired rows independently of dispatch.
- [x] WORK-002 · P0 · Done · WORK-001 — Drain bounded batches → Drain eligible work within a configurable time and count budget, then yield.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Worker tests](../apps/api/test/background.test.ts) passed for count, time and shutdown boundaries. See [worker settings](worker-operations.md).
- [x] WORK-003 · P0 · Done · WORK-002 — Prioritize expiring requests → Order eligible actions by deadline with deterministic ties and no dispatch after expiry.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Scheduling tests](../apps/api/test/actions.test.ts) covered deadlines, deterministic ties and expired proposals.
- [x] WORK-004 · P0 · Done · WORK-003, ORG-005 — Schedule tenants fairly → A sustained backlog from one tenant cannot starve a second workspace.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Concurrent claims](../apps/api/test/actions.test.ts) alternated workspaces across three rounds using a shared cursor.
- [x] WORK-005 · P0 · Done · GH-007, WORK-004 — Enforce shared provider backoff → Persist delay per installation across processes and isolate unaffected tenants.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Backoff tests](../apps/api/test/actions.test.ts) cover shared delays after throttling and exhaustion without stopping a second installation.
- [x] WORK-006 · P0 · Done · WORK-002 — Replace slow fallback → A dropped wake still schedules eligible work before its deadline under target load.
- [x] WORK-007 · P0 · Done · WORK-006, OPS-001 — Supervise the worker → Restart failed workers automatically and drain leases on clean shutdown.
  - Codex · 28 December 2026 · 567d219 · [Compose restart](worker-operations.md#crash-rehearsal-on-22-december-2026) and [PostgreSQL shutdown test](../apps/api/test/actions.test.ts) verified automatic recovery and a single drained claim. Hosted supervision still needs verification during approved production rollout.
- [x] WORK-008 · P0 · Done · WORK-007 — Rehearse process crash → Kill worker before and after dispatch in a fixture, then verify safe recovery.
  - Codex · 28 December 2026 · 567d219 · [Process termination fixtures](worker-operations.md#crash-rehearsal-on-22-december-2026) passed on both sides of mock publication without a repeat write.
- [x] WORK-009 · P0 · Done · WORK-002 — Exercise late responses → Abandoned leases permit read-back only and stale workers cannot overwrite a newer outcome.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Lease takeover tests](../apps/api/test/actions.test.ts) preserved read-back evidence when an old worker returned late.
- [x] WORK-010 · P0 · Done · ORG-006 — Expose a review queue → Agent owner sees unresolved actions with target, marker, attempts and next safe step.
  - Codex · 19 December 2026 · Working tree based on 13d9f74 · [Owner queue](../apps/web/src/features/agents/action-reviews.tsx) and [API tests](../apps/api/test/action-reviews.test.ts) covered owner scope, operation markers, attempts and review advice.
- [x] WORK-011 · P0 · Done · WORK-010 — Record review decisions → Append reviewer, time, evidence and outcome. Original action and receipt stay immutable.
  - Codex · 19 December 2026 · Working tree based on 13d9f74 · [Review decisions](../apps/api/test/action-reviews.test.ts) preserve action and receipt history, enforce immutable evidence and serialize concurrent outcomes.
- [x] WORK-012 · P0 · Done · WORK-011 — Close reviewed cases → Resolved items leave alerts without redispatch. Inconclusive cases remain open.
  - Codex · 19 December 2026 · Working tree based on 13d9f74 · [Review tests](../apps/api/test/action-reviews.test.ts) verified inconclusive and closed cases, agent counts and no redispatch.
- [x] WORK-013 · P0 · Done · ORG-005 — Recover failed webhooks → Inspect dead deliveries and retry with the original event ID and tenant scope.
  - Codex · 19 December 2026 · Working tree based on 13d9f74 · [Webhook recovery tests](../apps/api/test/api.test.ts) covered cross-tenant denial, one manual retry, original signed bytes, consent checks and abandoned leases.
- [x] WORK-014 · P0 · Done · ORG-005 — Add dispatch stop controls → Stop globally or per workspace, reconcile leases and require explicit safe resumption.
  - Codex · 19 December 2026 · Working tree based on 13d9f74 · [Operator controls](worker-operations.md) and [workspace tests](../apps/api/test/platform-workflows.test.ts) covered overlapping scopes and concurrent resumption. [Lease tests](../apps/api/test/actions.test.ts) verified read-back under a stop.
- [x] WORK-015 · P0 · Done · WORK-001 — Measure execution progress → Separate owner wait, approval-to-claim, remaining lifetime, throughput and failures.
  - Codex · 19 December 2026 · d1f54ff · [PostgreSQL checks](../apps/api/test/platform-workflows.test.ts) separate owner wait from worker latency and exclude retries across windows.
- [x] WORK-016 · P0 · Done · WORK-004, WORK-005 — Exercise parallel workers → Concurrent claimers reserve quota once and never duplicate provider effects.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Multiple database pools](../apps/api/test/actions.test.ts) exercised quota reservation and a single simulated publication during takeover.
- [x] WORK-017 · P0 · Done · WORK-001, WORK-002 — Regress expiry starvation → Seed 60 expired proposals followed by a fresh approval. Fresh work starts before expiry.
  - Codex · 19 December 2026 · Working tree based on 2557b9a · [Regression](../apps/api/test/actions.test.ts) reproduced zero posts before the fix and verified fresh work on the first poll afterward with a simulated provider.
- [x] WORK-018 · P0 · Done · GH-008, WORK-014 — Enforce final authorization → Pause, removal, revocation or policy changes before dispatch prevent a provider write.
  - Codex · 19 December 2026 · Working tree based on 13d9f74 · [Final checks](../apps/api/test/platform-workflows.test.ts) blocked publication after pause, policy change, removal, revocation, rebinding and operator stop.

## 5 · Agent and approval experience

- [x] AGENT-001 · P0 · Done · ORG-007 — Guide agent creation → New users can register external or managed agents, then connect to a workspace.
  - Codex · 19 December 2026 · 76b2763 · [Chromium](../tests/e2e/owner.spec.ts) connected managed and external agents with explicit consent using a local runtime fixture.
- [x] AGENT-002 · P0 · Done · AGENT-001 — Label identity assurance → Profiles distinguish paired assistants, managed agents and proof-verified external agents.
  - Codex · 19 December 2026 · 76b2763 · [Profile tests](../apps/api/test/platform-workflows.test.ts) distinguish managed custody and live pairing. [Registration](../apps/api/test/platform.test.ts) verifies external proof.
- [x] AGENT-003 · P0 · Done · AGENT-001, GH-010 — Pair a real MCP client → Record client version, successful pairing, permitted read and revocation.
  - Codex · 22 December 2026 · ff624d1 · [Live fixture](local-operations.md#isolated-github-and-mcp-read-trial). Paired SDK 1.32.2 over stdio and verified read and revocation.
- [x] AGENT-004 · P0 · Done · GH-001 — Verify pairing limits → Expired or reused codes and cross-workspace exchanges fail.
  - Codex · 19 December 2026 · Working tree based on 13d9f74 · [MCP tests](../apps/api/test/mcp-pairing.test.ts) covered expired, reused and competing exchanges, revoked bindings and mixed workspace tokens.
- [x] AGENT-005 · P0 · Done · AGENT-001 — Rotate external signing key → Independent client proves old and new keys, verifies continuity and reconnects with fresh consent.
  - Codex · 22 December 2026 · bbbd887 · [Independent client](agent-platform.md#external-key-continuity) verified dual proof, continuity, revocation and fresh consent.
- [x] AGENT-006 · P0 · Done · AGENT-005 — Verify historical receipts → Old public key verifies a pre-rotation receipt but cannot authorize new work.
  - Codex · 22 December 2026 · 586381e · [Research evidence](agent-platform.md#reviewing-a-historical-research-proof) verified after rotation. Old access and a second rotation signed by the retired key were denied.
- [x] AGENT-007 · P0 · Done · SEC-005 — Define signing recovery → Separate lost-key recovery from compromised seed recovery and test on disposable agents.
  - Codex · 28 December 2026 · [Signing recovery drills](incident-response.md#agent-signing-recovery) passed against disposable PostgreSQL 17 and local keys.
- [x] AGENT-008 · P0 · Done · ORG-013 — Exercise lifecycle controls → Pause, resume, disable and emergency pause preserve individual pause state and deny new work appropriately.
  - Codex · 19 December 2026 · 0124f9e · [Lifecycle tests](../apps/api/test/platform.test.ts) preserved individual pauses and isolated emergency controls.
- [x] AGENT-009 · P0 · Done · ORG-007 — Show cross-workspace access → Owner can identify and revoke one grant without affecting another workspace.
  - Codex · 19 December 2026 · 0124f9e · [Two workspaces](../apps/api/test/platform.test.ts) with identical names retained independent grants after revocation.
- [x] AGENT-010 · P0 · Done · GH-005, AGENT-009 — Explain approval origin → Display workspace, initiator, repository, issue, exact body, limits and expiry.
  - Codex · 19 December 2026 · 9a36319 · [Approval card](../apps/web/test/approval-guidance.test.ts) verified both initiators, exact text, repository, issue, workspace, calls left and UTC expiry.
- [x] AGENT-011 · P1 · Done · AGENT-010 — Revise a comment safely → Editing requires a fresh proposal and digest. Old approval never authorizes new text.
  - Codex · 22 December 2026 · 56aa302 · [Revision workflow](connected-workflows.md#revise-a-proposed-github-comment) and [PostgreSQL test](../apps/api/test/actions.test.ts) verify a new ID and digest, rejection of stale approvals, immutable approved text and one exact mock publication after a lost response.
- [x] AGENT-012 · P0 · Done · AGENT-010 — Race decisions in two browsers → Only one decision commits and both sessions converge on the outcome.
  - Codex · 19 December 2026 · 9a36319 · [Chromium](../tests/e2e/owner.spec.ts) raced two isolated sessions. One decision committed and both displayed the same outcome after the losing session opened history.
- [x] AGENT-013 · P0 · Done · AGENT-010, WORK-018 — Test changed conditions → Expiry, payload mismatch or revoked access prevents stale approval or dispatch.
  - Codex · 19 December 2026 · 9a36319 · [Action tests](../apps/api/test/actions.test.ts) rejected changed content and digests and blocked expired or revoked dispatch.
- [x] AGENT-014 · P0 · Done · WORK-012 — Explain unresolved outcomes → Distinguish stale, failed, unknown and reviewed cases with safe recovery guidance.
  - Codex · 19 December 2026 · 639aef5 · [Approval guidance](../apps/web/test/approval-guidance.test.ts) distinguishes uncertain outcomes from verified receipts.
- [x] AGENT-015 · P1 · Done · AGENT-014 — Provide in-app notifications → Pending requests and unresolved actions link to authorized detail and clear on resolution.
  - Codex · 21 December 2026 · 152c309 · [Owner notifications](api-contract.md#owner-notifications) scope counts to the personal session. [Browser checks](../tests/e2e/owner.spec.ts) open both lists and clear notices after competing decisions and a recorded review.
- [x] AGENT-016 · P0 · Done · AGENT-009 — Explain access boundaries → Pairing and revocation identify permissions controlled by Onleash and any independent access.
  - Codex · 19 December 2026 · 0124f9e · [Connection card](../apps/web/test/connection-card.test.ts) identifies the scope and independent access.
- [x] AGENT-017 · P0 · Done · ORG-018, AGENT-010 — Prove owner-only approval → An organization owner or admin cannot approve another person's action.
  - Codex · 19 December 2026 · b5e87e1 · [Workspace permission tests](../apps/api/test/platform-workflows.test.ts) keep another agent owner's action pending after approval and rejection attempts by all three workspace roles, delegated sessions and integration keys.

## 6 · Security and privacy

- [x] SEC-001 · P0 · Done · BASE-010 — Model threats and trust → Document actors, protected data, authority boundaries and abuse controls for each workflow.
  - Codex · 19 December 2026 · 06826e1 · [Threat model](architecture/threat-model.md) maps data, actors, controls and residual risks.
- [x] SEC-002 · P0 · Done · SEC-001, ORG-017 — Review endpoint permissions → Map every protected route to an explicit role, resource and negative test.
  - Codex · 19 December 2026 · 99f7aae · [Route inventory](route-permissions.md) checked 112 operations with 107 denied probes and five public operations.
- [x] SEC-003 · P0 · Done · SEC-004, ORG-020 — Verify deployed runtime grants → Requires the approved production service identities. Check effective permissions, ledger protection and restricted data access.
  - 1 January 2027 · [Candidate runtime checks](worker-operations.md#candidate-worker-readiness) verified both restricted runtime identities and grants against ledger 0046. Worker processing remains disabled.
  - 1 January 2027 · The [local on-demand trial](worker-operations.md#on-demand-worker-rehearsal) used restricted API and worker grants. Eight actions verified, one revoked action cancelled, and a repeated wake made no provider calls. Hosted worker verification remains open.
  - 31 December 2026 · [Closed deployment](vercel-deployment.md#closed-public-candidate-on-31-december-2026) · The API pool passed runtime readiness with ledger 0046. The worker service remains undeployed.
  - 31 December 2026 · [Protected builds](environment-boundaries.md#candidate-checks-on-31-december-2026) checked both restricted logins on ledger 0046. Runtime verification remains open.
  - 30 December 2026 · The [candidate ledger and catalog](environment-boundaries.md#candidate-upgrade-through-0046) passed through 0046. Deployed role probes remain open.
  - Codex · 30 December 2026 · [Restricted role checks](RELEASE-CHECKLIST.md#restricted-role-checks-on-30-december-2026) caught a column-level grant missed by the table check. Both updated protected probes passed. Full deployment verification remains open.
  - 30 December 2026 · [Local grant checks](../apps/api/test/privileges.test.ts) reject missing API role management, API delivery updates, worker access to custom roles, worker destination updates and missing worker retry permissions. Repeat on deployed roles after migration 0046.
  - [Startup and readiness](environment-boundaries.md#api-and-worker-startup) now enforce dedicated Neon service bindings and restricted review access on the running connection pool. Full-stack evidence remains pending.
- [x] SEC-004 · P0 · Done · BASE-009 — Separate database credentials → Migration, API and worker roles have distinct minimum grants tested with real queries.
- [x] SEC-005 · P0 · Done · BASE-009 — Manage production secrets → Inventory custodians, access, rotation and revocation without storing secret values in Git.
  - Codex · 28 December 2026 · 4bf48a9 · [Credential inventory](credential-inventory.md) records custodians, consumer access, rotation and revocation. Independent recovery and compromise exercises remain open.
- [ ] SEC-006 · P0 · Verification · BASE-009 — Verify ingress policy → Check HTTPS, effective headers, proxy address handling, shared-IP budgets and callback origins.
  - 1 January 2027 · Two approved passkey starts returned the candidate web relying party. At 05:59 UTC the minute changed from zero hits to one source bucket with two hits through web and direct API combined. Authenticated two-source and callback checks remain open.
  - 31 December 2026 · [Closed deployment](vercel-deployment.md#closed-public-candidate-on-31-december-2026) · Public HTTPS, cache and referrer checks passed. End-to-end source relay and shared-IP budgets remain open.
  - 31 December 2026 · [Candidate ingress](environment-boundaries.md#candidate-checks-on-31-december-2026) is configured on API and web. Runtime header and rate-limit tests remain outstanding.
  - Codex · 30 December 2026 · [Local browser tests](../tests/e2e/owner.spec.ts) verified private response headers and clean redirects on all three owner GitHub callback routes. Hosted verification remains open.
  - 30 December 2026 · [Hosted sign-in limits](RELEASE-CHECKLIST.md#hosted-sign-in-limits) verified source relay and shared budgets on protected probes. Verify browser headers and callbacks on the deployed application.
- [x] SEC-007 · P0 · Done · SEC-001 — Review browser request controls → Verify cookie flags, origin validation, session expiry and server-action authorization.
  - Codex · 19 December 2026 · cf971f8 · [Browser controls](browser-request-controls.md) reject missing and cross-site origins and unknown audiences. Hosted ingress remains under SEC-006.
- [x] SEC-008 · P0 · Done · ORG-018 — Check redaction → Synthetic canaries do not appear in logs, analytics, unauthorized exports or error responses.
  - Codex · 21 December 2026 · 9c5700d · [Two-owner canary tests](../apps/api/test/redaction.test.ts) cover metrics, malformed historical labels, unauthorized exports, errors and request logs. Hosted log collection remains a release check.
  - Codex · 19 December 2026 · 661cb2f · [Redaction canaries](redaction.md) covered API logs, router errors, metrics and exports. Browser analytics and hosted logs remain unverified.
- [x] SEC-009 · P0 · Done · SEC-001 — Set retention policy → Document purpose, duration, deletion, backup expiry and exceptions for each data class.
  - Codex · 19 December 2026 · 818d0d8 · [Owner preview targets](retention.md) cover operational data for 14 days, audit evidence for 30 and backup expiry after seven. Enforcement remains separate.
- [x] SEC-010 · P0 · Done · SEC-009 — Implement retention jobs → Prove cleanup on aged fixtures while preserving permitted evidence and referential integrity.
  - 30 December 2026 · The owner accepted [Neon internal retention](retention.md#recovery-copy-inventory). All 63 selected PostgreSQL and expiry tests passed, including scoped deletion, retained evidence, holds, foreign keys and replay protection. Local owner and rehearsal inventories retained one and four pairs respectively with no exceptions. This closes the implementation and aged-fixture checks. Historical and off-device copies remain unconfirmed under SEC-011.
  - [Scheduled cleanup](retention.md#batch-limits) skips busy credentials across the sign-in and authorization flows. Updated worker grants and recurring readiness checks require deployment together. Local database trials passed. Hosted scheduling remains open.
  - [Retention overviews](retention.md#operator-command) cover account, agent, workspace and connection scopes. Released registration markers remain visible for recurring review after case details expire.
  - Codex · 29 December 2026 · ebef2e1 · [Token cleanup](../apps/api/test/platform.test.ts) reproduced a lock timeout on an expired connection token. Cleanup now removes unlocked expired tokens first, collects the skipped token after release and preserves the live credential. Provider and off-device backup expiry remain unverified.
  - Codex · 29 December 2026 · [Provider and local inventory](retention.md#recovery-copy-inventory) found a 30-day Neon internal version policy. Owner retained the seven-day limit. The decision on 30 December supersedes this restriction. No matching copies were found in four additional local roots. Four entries were skipped. [Expiry tests](../apps/api/test/backup-expiry.test.ts) verified read-only warnings and overdue failures. Historical provider and off-device coverage remain unresolved.
  - Codex · 27 December 2026 · 9f1f2fb · [Read-only Neon review](retention.md#recovery-copy-inventory) confirmed a six-hour history window, no snapshots and no schedule on both main branches. Physical deletion and independent exports remain unverified.
  - Codex · 27 December 2026 · 69652c2 · Reproduced partial key and archive failures, then passed all five [write tests](../scripts/backup-pair.test.mjs). Rechecked both [local inventories](retention.md#recovery-copy-inventory) without modifying backups. Independent copies and provider deletion timelines remain open.
  - Antigravity · 25 December 2026 · 58072d8 working tree · After explicit owner approval and a verified scratch restore of the fresh ledger 0016 backup, retired all five overdue 18 December legacy pairs (ledgers 0010 and 0012–0015, key first then archive) in [legacy capture review](retention.md#legacy-capture-review). Both local inventories now report 1 retained and 0 legacy/expired/invalid/missing/unexpected. Off-device copies and hosted provider deletion timelines remain open.
  - Antigravity · 25 December 2026 · f4d68fe working tree · Read-only inventory at 16:30 UTC confirmed `onleash-owner` (1 retained, 5 legacy, 0 invalid/missing/unexpected) and `onleash-rehearsal` (1 retained, 0 legacy/invalid/missing/unexpected). All five 18 December legacy pairs are past 168 hours and await owner retirement approval; no files removed. Hardened partial-write key cleanup in [docker-restore-check.mjs](../scripts/docker-restore-check.mjs).
  - Codex · 25 December 2026 · fa3987b · [Candidate backup review](retention.md#recovery-copy-inventory) confirmed separate Neon projects, each with six hours of history and no scheduled snapshots. No hosted backup was changed.
  - Codex · 25 December 2026 · d205c1d · [Manual expiry review](retention.md#legacy-capture-review) retired one overdue development pair after two successful restores. Rehearsal and owner stores now reject cross-project copies of new archives. Five legacy pairs and provider verification remain.
  - Codex · 25 December 2026 · 522bbca · [Historical database review](retention.md#recovery-copy-inventory) confirmed no scheduled backups or point-in-time recovery available to the owner. Do not rely on hosted recovery for this project.
  - Codex · 25 December 2026 · 93cbd01 · [Legacy restore checks](local-operations.md#legacy-restore-verification) rejected missing, expired and mismatched dates. A disposable matching archive restored successfully. Independent copies and overdue retirement remain open.
  - Codex · 24 December 2026 · a93234f · [Refresh cleanup](retention.md#refresh-keys) passed scoped expiry, hold refusal, lock skipping and retry checks. [Copy review](retention.md#recovery-copy-inventory) found unconfirmed local storage and incomplete hosted evidence.
  - Codex · 24 December 2026 · 4b36fcb · [Legacy archive review](retention.md#legacy-capture-review) recovered all six dump dates and matched their ledger checksums. One pair exceeds seven days. No files were removed.
  - Codex · 24 December 2026 · 638c25a · [Request key cleanup](retention.md#request-content) covered active and expired legacy inputs, hold refusal, bounded batches, concurrent retries and independent workspaces. Hosted copies, legacy backup dates and unresolved holds remain open.
  - Codex · 24 December 2026 · def76fa · [Scratch restore](retention.md#local-archive-expiry) preserved request expiry, recovery blocks and retired key suppression. Six legacy pairs lack authenticated capture dates. Hosted copies and unresolved holds remain open.
  - Partial · d2894cb · [Team batch](retention.md#workspace-maintenance-rehearsal) verified on disposable PostgreSQL. Codex · 21 December 2026 · 27b580a · [Research maintenance](retention.md#research-result-maintenance) passed aged fixtures, concurrent cleanup and privilege checks. Other classes and backup expiry remain open.
  - Partial · Codex · 22 December 2026 · [Delivered webhook maintenance](retention.md#delivered-webhook-maintenance) verifies acknowledgement backfill, bounded cleanup and immutable replay markers on disposable PostgreSQL. Unresolved deliveries, remaining qualification content and backup expiry remain open.
  - Partial · Codex · 22 December 2026 · [Expired participant proof cleanup](retention.md#expired-participant-proofs-and-rate-windows) passes bounded credential expiry, concurrent rate-window updates and runtime grant fixtures. Hosted enforcement remains pending.
  - Partial · Codex · 22 December 2026 · 096f0cb · [Installation budgets](retention.md#github-installation-budgets) passed bounded expiry, cooldown preservation and restricted role tests.
  - Partial · Codex · 22 December 2026 · b3977d0 · [Execution charge maintenance](retention.md#execution-charges) passed bounded tenant cleanup, unresolved charge protection and migration replay. Audit expiry and backup verification remain open.
  - Partial · Codex · 22 December 2026 · 960cced · [Lifecycle audit expiry](retention.md#agent-lifecycle-history) passed isolated owner, concurrency and resolution tests. Connection history and backup expiry remain open.
  - Partial · Codex · 22 December 2026 · c3ae2dd · [Closed grant history](retention.md#closed-grant-history) passed hold, cross-workspace and completion checks. Remaining audit classes and backup expiry stay open.
  - Partial · Codex · 22 December 2026 · 8873e8c · [Qualification setup cleanup](retention.md#qualification-setup-steps) passed on disposable PostgreSQL. Approval reconciliation and other audit classes remain open.
  - Partial · Codex · 22 December 2026 · 7c75771 · [Dispatch history](retention.md#dispatch-history) passed scoped pair expiry, active stop and unresolved review tests.
  - Partial · Codex · 22 December 2026 · 849480c · [Standalone decisions](retention.md#standalone-decisions) passed aged grant, linked evidence, replay and workspace isolation checks.
  - Partial · Codex · 22 December 2026 · 7cc3de8 · [Local archive expiry](retention.md#local-archive-expiry) passed. Hosted and independent copies remain open.
  - Partial · Codex · 23 December 2026 · 30b8d15 · [GitHub receipts](retention.md#github-receipts) separate content removal from evidence expiry. Action history remains open.
  - Partial · Codex · 23 December 2026 · 6263f84 · [Terminal GitHub actions](retention.md#terminal-github-actions) cover proposals, transitions and attempts after grant closure. Review records remain open.
  - Partial · Codex · 23 December 2026 · 43e1c5e · [Terminal research jobs](retention.md#terminal-research-jobs) passed replay and evidence preservation checks.
  - Partial · Codex · 23 December 2026 · 155361a · [Operator command](retention.md#operator-command) previews 13 collections. The local apply rehearsal preserved the active dispatch stop.
  - Partial · Codex · 23 December 2026 · a149153 · [Grants and events](retention.md#grants-and-events) add two maintenance collections with checks for replay and outstanding references.
  - Partial · Codex · 23 December 2026 · 64a0085 · [Superseded check results](retention.md#superseded-check-results) preserve carried observations and outstanding delivery evidence.
  - Partial · Codex · 23 December 2026 · db0a716 · [Disabled agent profiles](retention.md#disabled-agent-profiles) clear personal fields after 14 days while preserving replay protection.
  - Partial · Codex · 23 December 2026 · a819197 · [GitHub binding cleanup](retention.md#github-binding-cleanup) covers archived workspaces and preserves proposal references.
  - Partial · Codex · 23 December 2026 · f7c9314 · [Archived settings](retention.md#archived-workspace-settings) preserve owner access and protect outstanding references.
  - Partial · Codex · 23 December 2026 · 15c6507 · [Participant GitHub records](retention.md#participant-github-records) passed expiry, isolation and rollback checks.
  - Partial · Codex · 23 December 2026 · 80f6a00 · [Operator preflight](retention.md#operator-command) rejects incompatible migration ledgers and offers a count-only workspace preview.
  - Partial · Codex · 23 December 2026 · 1f37697 · [Research grant rehearsal](retention.md#research-grant-rehearsal) passed early refusal, ordered cleanup, repeat execution and sibling workspace checks.
  - Partial · Codex · 23 December 2026 · 3144c44 · [Approval setup expiry](retention.md#approval-setup) preserves signed evidence and excludes mismatched observations.
  - Partial · Codex · 23 December 2026 · 4aea7a9 · [Request destination cleanup](retention.md#delivered-webhook-maintenance) preserves the consent digest and skips unresolved deliveries.
  - Partial · Codex · 23 December 2026 · da14427 · [Expired consent proofs](retention.md#expired-consent-proofs) retain withdrawal markers and skip unsettled requests.
  - Partial · Codex · 23 December 2026 · c640b02 · [Approval history cleanup](retention.md#approval-history) preserves withdrawals and removes settled observations before consent expiry cleanup.
  - Partial · Codex · 23 December 2026 · 5e62ebf · [Final report expiry](retention.md#final-qualification-reports) clears signed results and preserves replay keys and explicit unavailable outcomes.
  - Partial · Codex · 23 December 2026 · 3f8eafc · [Local backup inventory](retention.md#local-archive-expiry) reports counts without identifiers. Hosted copies and legacy age review remain open.
  - Partial · Codex · 23 December 2026 · 22d7f98 · [Signed report replay](retention.md#signed-report-replay-rehearsal) preserves the request ID and rejects changed input without sending another webhook.
  - Partial · Codex · 23 December 2026 · 932e543 · [Account suppression review](retention.md#account-suppression-review) flags aged restrictions and unexpected identity formats without returning identifiers.
  - Partial · Codex · 24 December 2026 · 3761fa1 · [Retired agent keys](retention.md#retired-agent-keys) passed populated upgrades, scoped expiry, runtime role restrictions and reuse checks on disposable PostgreSQL. Independent backup expiry remains open.
  - Partial · Codex · 24 December 2026 · b78b2a6 · [Request content](retention.md#request-content) passed expiry, replay, hold, concurrency and runtime role checks. Hosted copies remain unverified.
  - Partial · Codex · 24 December 2026 · a399150 and c306225 · [Account closure](account-recovery.md#export-and-delete-an-account) retires keys and cancels research. [Suspension history](retention.md#workspace-suspensions) and [recovery cleanup](retention.md#recovery-claims) preserve active restrictions. Verified on disposable PostgreSQL.
- [ ] SEC-011 · P0 · Blocked · SEC-009, SEC-010 — Publish privacy and usage policies → Requires approved wording and contact. Published terms match actual collection and deletion.
  - 30 December 2026 · The [draft](preview-policy-draft.md) includes the owner-approved contact and Neon policy. The owner approved the wording on 30 December. Verify historical providers and independent copies before requesting publication.
- [x] SEC-012 · P0 · Done · SEC-001 — Verify incident intake → Confirm private reporting, assigned triage contact and escalation drill.
  - Repository owner · 22 December 2026 · [Private escalation drill](incident-response.md#private-escalation-drill) passed in 8dbf5ae. GitHub private reporting enabled.
- [x] SEC-013 · P0 · Done · SEC-002, SEC-004 — Test defensive tenant fixtures → Negative tests cover mixed roles, sessions, keys, reports, receipts and queued operations.
  - Codex · 28 December 2026 · 4bf48a9 · [Negative tenant fixtures](tenant-isolation.md#automated-checks) passed on disposable PostgreSQL 17 covering role boundaries, sessions, workspace keys, reports, receipts and jobs. Independent review remains open.
- [x] SEC-014 · P0 · Done · BASE-012 — Monitor dependencies and secrets → Verify CI advisory gates, inert secret fixtures and exception expiry.
  - Codex · 19 December 2026 · a5cdcbd · [Release guard](../scripts/release-guards.test.mjs) passed inert credential, expiry and mandatory audit checks. [Backend CI](https://github.com/Samarth208P/onleash/actions/runs/50501191988) passed both audit commands on the preceding revision.
- [x] SEC-015 · P0 · Done · SEC-005 — Rehearse key compromise → Freeze writes, replace affected material, reauthorize and flag compromised verification periods.
  - Codex · 28 December 2026 · [Signing recovery drills](incident-response.md#agent-signing-recovery) passed against disposable PostgreSQL 17 and local keys.
- [ ] SEC-016 · P0 · Blocked · SEC-002, SEC-013 — Arrange independent security review → Record scope, reviewer and disposition before accepting sensitive workloads.
  - Codex · 29 December 2026 · 14b7840 · [Review scope and local baseline](independent-security-review.md) cover 114 operations and 19 passing checks, including shared admin removal. Reviewer assignment and independent disposition remain open.
- [x] SEC-017 · P0 · Done · SEC-009 — Align local archive inspection and expiry under SEC-010 → Reject empty snapshots, invalid encoding and missing dump signatures before verification or expiry. Preserve both files.
  - Codex · 24 December 2026 · ad8e8f6 · [Archive tests](../apps/api/test/backup-expiry.test.ts) passed four invalid fixtures. The Compose rehearsal restored a valid dump. Legacy dates and independent copies remain under SEC-010.

## 7 · Hosting, monitoring and recovery

- [x] OPS-001 · P0 · Done · BASE-009 — Compare hosting options → Document current commercial terms, worker support, storage, quotas and free-tier gaps.
  - Codex · 28 December 2026 · 567d219 · [Hosting comparison](capacity.md#free-hosting-review) covers commercial costs, idle memory, compute, storage and transfer. No purchase or capacity certification.
- [x] OPS-004 · P0 · Done · SEC-004 — Rehearse migrations locally → Measure index timing and concurrent write blocking, verify checksums and test restricted permissions on disposable PostgreSQL.
  - Codex · 30 December 2026 · Working tree based on 6f52f4d · Three [local upgrades through 0046](environment-boundaries.md#local-migration-through-0046) verified 50,000 backfills each, all 46 checksums and 12 index rebuilds. Observed writer waits reached 2,177 ms. Six [privilege](../apps/api/test/privileges.test.ts) and [binding](../apps/api/test/service-binding.test.ts) checks passed after the grant script rename. Production grants still require SEC-003.
- [x] OPS-005 · P0 · Done · AUTH-002, GH-003 — Validate hosted integrations → Exercise OAuth, passkey origin and installation callback.
  - Codex · 2 January 2027 · [Integration evidence](vercel-deployment.md#guided-agent-connections-on-2-january-2027) · The owner completed OAuth and the installation callback. The fixture binding is active. Both passkey starts returned the candidate relying party.
  - 1 January 2027 · [Installation tests](../apps/api/test/github-setup.test.ts) confirmed that an origin without both client settings hides setup and rejects new attempts before recording state. The [candidate API rollout](vercel-deployment.md#github-login-rollout-on-1-january-2027) now includes both client pairs. Installation verification remains open.
  - 31 December 2026 · [Separate candidate registrations](environment-boundaries.md#candidate-checks-on-31-december-2026) saved. No installations, keys or webhook delivery. Hosted integration tests remain pending.
- [x] OPS-006 · P0 · Done · SEC-001 — Structure operational logs → Emit correlation ID, operation, latency and safe outcome without raw provider content.
  - Codex · 19 December 2026 · 8a92827 · [API canaries](../apps/api/test/api.test.ts) passed for route templates, latency, outcomes and server-issued IDs.
- [x] OPS-007 · P0 · Done · WORK-015 — Monitor worker progression → Stalled action dispatch is visible while API and database heartbeat remain healthy.
  - Codex · 19 December 2026 · d1f54ff · [Stalled dispatch](../apps/api/test/platform-workflows.test.ts) detected after 75 seconds with healthy readiness.
- [x] OPS-008 · P0 · Done · OPS-007, WORK-012 — Monitor queues → Show oldest approved work, expired leases, dead deliveries and unresolved reviews.
  - Codex · 19 December 2026 · 268f48f · [Queue snapshots](../apps/api/test/platform-workflows.test.ts) cover oldest approval, expired lease, dead delivery and review resolution.
- [x] OPS-009 · P0 · Done · OPS-006 — Measure service health → Report request errors, latency, pool pressure, storage and provider headroom.
  - Codex · 19 December 2026 · 8399f35 · [Local operations](local-operations.md) report API errors and latency, database pressure, storage and installation headroom. Checked on disposable PostgreSQL 17.
- [x] OPS-010 · P0 · Done · OPS-008, OPS-009, WORK-007 — Exercise operational alerts → Stalled dispatch alerts a named contact within 60 seconds.
  - Codex · 30 December 2026 · Working tree based on 6f52f4d · The repository owner acknowledged the [local alert](worker-operations.md#monitored-local-drill) in 31,224 ms and confirmed escalation and recovery.
  - 30 December 2026 · The [restricted monitor](worker-operations.md#dispatch-notifications) matched the full queue report on local PostgreSQL. Its role was denied access to action bodies, repositories, token hashes and both tested mutations. Production configuration remains open.
  - 30 December 2026 · [Monitor tests](../scripts/dispatch-alerts.test.mjs) exercised warnings, escalation, recovery, redaction and retry after lost acknowledgements with a simulated receiver.
- [x] OPS-011 · P0 · Done · SEC-005 — Automate encrypted backups → Verify scheduled, access-controlled copies with integrity checks and expiry.
  - Codex · 28 December 2026 · cbd5e83 · [Repeating task](local-operations.md#monitor-recurring-backups) passed two scheduled backups, stored restores, access checks and expiry previews. The monitor detected incomplete coverage. The temporary schedule was removed.
  - Codex · 28 December 2026 · 3ddaa07 · [One-time scheduled backup](local-operations.md#scheduled-backup-rehearsal) passed capture, stored restore, access and expiry checks. The temporary schedule was removed. Recurring coverage remains open.
- [x] OPS-012 · P0 · Done · OPS-011 — Protect recovery material → Restore signing keys, seeds, roles and secrets from separately protected copies.
  - Codex · 28 December 2026 · cbd5e83 · [Offline credential restore](credential-inventory.md#offline-recovery-rehearsal) passed signing, managed proof, shared secret and restricted role checks. Cross-device recovery and hosted restoration remain unverified.
- [x] OPS-013 · P0 · Done · OPS-012, OPS-004 — Restore into disposable local PostgreSQL → Keep dispatch disabled, compare checksums and counts and record recovery time and data loss.
  - Codex · 30 December 2026 · Working tree based on 6f52f4d · Three [restore drills](local-operations.md#signed-delivery-recovery-drill) matched all 56 table counts and checksums. Each lost one deliberate post-backup row. The longest restore through reconciliation took 1,149 ms.
- [x] OPS-014 · P0 · Done · OPS-013 — Verify restored authority → Validate an old receipt and a new test signature, then reconcile uncertain attempts.
  - Codex · 30 December 2026 · Working tree based on 6f52f4d · [Signed evidence](local-operations.md#signed-delivery-recovery-drill) passed verification before retry. Each test verified a fresh signature and two attempts with one effect.
- [x] OPS-015 · P0 · Done · OPS-014 — Rehearse rollback → Compatible prior build reads history, grants survive and resumed workers do not replay writes.
  - Codex · 30 December 2026 · Working tree to separately built 6f52f4d · [Local rollback](local-operations.md#local-rollback-drill) completed in 1,985 ms on ledger 46. Three operations verified, with two simulated publications and no replay or access after revocation.
- [x] OPS-016 · P0 · Done · BASE-010 — Track releases → Record revision, schema compatibility, rollout owner, canary and rollback target.
  - Codex · 21 December 2026 · 8e8a530 · [Local release record](RELEASE-CHECKLIST.md#release-records) pins the canary, owner and fallback with a matching migration tree. Production gates remain open.
- [x] OPS-017 · P0 · Done · SEC-012 — Assign incident ownership → Document responsible contact, escalation, containment, recovery and post-incident review.
  - Repository owner · 22 December 2026 · [Incident ownership and recovery](incident-response.md) recorded in 8dbf5ae.
- [ ] OPS-018 · P0 · Verification · OPS-009, SAAS-012 — Meter seven consecutive days → Use a local mixed workload and reconcile with production plan limits. Record daily usage, monthly projection and remaining headroom.
  - 1 January 2027 · [Local mixed workload](capacity.md#local-metering-in-january-2027) measured day one. Six local runs scheduled. The [weekly report](../scripts/trial-week.mjs) preserves late completions and withholds projections until all seven UTC days close. Reconcile actual results and plan limits before closing.
  - Codex · 29 December 2026 · [Daily usage reconciliation](capacity.md#daily-usage-reconciliation) checks calendar continuity and projects headroom from a synthetic week. Seven consecutive measured days remain outstanding.
- [x] OPS-019 · P0 · Done · WORK-007, WORK-016, SAAS-007 — Measure realistic capacity → Exercise mixed tenants, bursts, provider delays and backlog recovery at declared peak.
  - 1 January 2027 · Two [low usage trials](capacity.md#low-usage-trial-on-1-january-2027) met the local peak of 30 reads per minute after the burst. Both drained within 1,673 ms.
  - 30 December 2026 · Four [mixed runs](capacity.md#competing-queues-on-30-december-2026) verified 276 actions and 40 competing deliveries. The owner left the peak undecided.
  - 30 December 2026 · Two [local runs](RELEASE-CHECKLIST.md#migration-0046-readiness-review) each verified 30 reads inside the sustained minute, excluding 24 initial actions. Final drain took at most 1,653 ms.
  - Codex · 29 December 2026 · 10c09dd · Three [one-minute local trials](capacity.md#sustained-local-action-traffic) verified 162 actions with one receipt and one charge each. The slowest final drain took 1.667 seconds. Sustained traffic and competing queues remain open.
  - Codex · 29 December 2026 · 807ec87 · [Three local bursts](capacity.md#mixed-workspace-burst-trial) verified 72 actions and independent progress through a simulated provider delay. Worst drain time was 6.932 seconds. Declared peak and sustained traffic remain open.
- [ ] OPS-020 · P0 · Ready · OPS-018, OPS-019 — Define scaling thresholds → Record measured safe limits, recovery objectives, expansion triggers and cost risks.
  - The [forecast](../scripts/forecast.mjs) now combines daily reconciliation, repeated throughput measurements and recovery objectives. Production plan limits and approved objectives remain open.

## 8 · Self-service and usage controls

- [x] SAAS-001 · P0 · Done · ORG-007, AUTH-001 — Enable self-service onboarding → A new user creates a workspace without operator approval in a release fixture.
  - Codex · 28 December 2026 · 332be96 · [GitHub signup](../tests/e2e/owner.spec.ts) created two workspaces through the release build without operator approval using a controlled OAuth provider.
- [x] SAAS-002 · P0 · Done · BASE-010 — Configure plan limits → One server configuration defines all initial limits and reset periods.
  - Codex · 19 December 2026 · 0ef9306 · [Server limits](../apps/api/src/plan.ts) define seven launch limits and UTC daily accounting.
- [x] SAAS-003 · P0 · Done · SAAS-002, SAAS-004 — Enforce resource ceilings → Check owned workspace limits at creation and transfer, member limits at invitation acceptance, and agent, installation, proposal, execution and comment limits before effects.
  - Codex · 19 December 2026 · 0ef9306 · [Seat races](../apps/api/test/platform.test.ts) and [proposal limits](../apps/api/test/actions.test.ts) passed alongside workspace, team and installation tests.
- [x] SAAS-004 · P0 · Done · SAAS-002, ORG-005 — Reserve usage atomically → Concurrent requests at the limit cannot overspend. Retries reuse reservations.
  - Codex · 19 December 2026 · 0ef9306 · [Concurrent claims](../apps/api/test/plan.test.ts) capped both daily allowances and reused reservations after midnight.
- [x] SAAS-005 · P0 · Done · SAAS-003 — Show workspace usage → Authorized users see consumption matching database counters.
  - Codex · 19 December 2026 · 5888e73 · [Role checks](../apps/api/test/platform-workflows.test.ts) compared counters and excluded ordinary members.
- [x] SAAS-006 · P0 · Done · SAAS-005 — Explain capacity → Display remaining allowance, limiting policy and exact next reset time.
  - Codex · 19 December 2026 · 5888e73 · [Workspace journey](../tests/e2e/owner.spec.ts) checked remaining allowance. [API checks](../apps/api/test/plan.test.ts) verified UTC reset.
- [x] SAAS-007 · P0 · Done · SAAS-003, WORK-004 — Isolate capacity → Saturate one tenant while a second continues making progress.
  - Codex · 19 December 2026 · 0ef9306 · [Capacity checks](../apps/api/test/plan.test.ts) admitted work in a second workspace after the first reached both daily ceilings.
- [x] SAAS-008 · P0 · Done · SAAS-003, SAAS-012 — Apply infrastructure thresholds → Exercise 50, 75 and 90 percent responses with synthetic readings.
  - Codex · 19 December 2026 · 0cf12d7 · [Admission tests](../apps/api/test/platform-workflows.test.ts) exercise 50%, 75% and 90%, replay, revocation and new registrations.
- [x] SAAS-009 · P0 · Done · SAAS-006 — Explain blocked operations → Show actionable quota, service outage and retry states without exposing tenant data.
  - Codex · 19 December 2026 · 0cf12d7 · [Web recovery tests](../apps/web/test/action-reviews.test.ts) replace raw outage and limit responses with safe guidance. Chromium exercised cancellation and recovery.
- [x] SAAS-010 · P0 · Done · ORG-015 — Suspend and reactivate workspaces → Only authorized service operators can act, with reason, actor, time and review trail.
- [x] SAAS-011 · P0 · Done · SAAS-008, SAAS-010 — Preserve safety controls → Users can sign in, revoke and export permitted records while new work is capped.
  - 21 December 2026 · a54bd89 · [Operator recovery](worker-operations.md) and [PostgreSQL tests](../apps/api/test/platform-workflows.test.ts) cover reviewed resumption, concurrent reviewers, separate dispatch stops, quota preservation and owner export and revocation at 90% capacity. [Account tests](../apps/api/test/accounts.test.ts) cover sign-in at the same threshold.
- [x] SAAS-012 · P0 · Done · OPS-009 — Forecast costs → Project monthly consumption per limited resource and flag missing measurements.
  - Codex · 19 December 2026 · 7225031 · [Capacity forecast](capacity.md) covers seven resources, missing readings and projected overages with synthetic measurements.
- [x] SAAS-013 · P1 · Done · SAAS-002 — Plan future paid migration → Document entitlements and grandfathering without adding payment collection.
  - Codex · 21 December 2026 · eae4b72 · [Migration proposal](capacity.md#proposed-migration-from-owner-preview) maps preview entitlements, grandfathering, opt-in changes and rollback. No billing enabled.

## 9 · Design and usability

- [x] UX-001 · P0 · Done · BASE-008 — Map entry routes → Inventory links, stale redirects, demo, legacy portal and current workspace destinations.
  - Codex · 19 December 2026 · c90483f · [Entry map](entry-routes.md) covers 24 pages and handlers. The documentation check rejects stale or missing routes.
- [x] UX-002 · P1 · Done · UX-001 — Unify interface components → Review forms, dialogs, type, spacing, status labels and interaction feedback across core routes.
  - Codex · 22 December 2026 · 44e7ed8 and f3a9de3 · [Workspace component review](entry-routes.md#workspace-component-review) covered forms, dialog focus, feedback, narrow layouts and unique skip targets.
- [x] UX-003 · P0 · Done · UX-001 — Clarify landing page → One primary path leads to real onboarding with legacy experiences clearly identified.
  - Codex · 21 December 2026 · 7aa57e1 · [Chromium](../tests/e2e/owner.spec.ts) followed the primary link to sign-in and checked legacy labels.
- [x] UX-004 · P0 · Done · UX-003 — Prove demo isolation → Sample actions never contact an external account and reset independently from signed-in state.
  - Codex · 21 December 2026 · 7aa57e1 · [Sample edits, decisions, receipts, resets and revocation](../apps/web/test/check-demo.mjs) stayed local while an authenticated session retained its pending approval.
- [x] UX-005 · P0 · Done · SAAS-001 — Guide first login → Owner sees setup progress and can return to an interrupted connection.
  - Codex · 29 December 2026 · 7024ae1 · [Invitation tests](../tests/e2e/owner.spec.ts) verified progress and selection after reload with fresh permission review and no grant before confirmation.
- [x] UX-006 · P0 · Done · ORG-007 — Clarify workspace context → Switcher and action screens always identify the active organization, including after refresh.
  - Codex · 21 December 2026 · ad86c5e · [Browser checks](../tests/e2e/owner.spec.ts) covered cross-tab switching, reloading and the event dialog.
- [x] UX-007 · P0 · Done · ORG-009, UX-006 — Improve team settings → Members understand role limits, invitation status and removal consequences.
  - Codex · 21 December 2026 · 8e8a530 · [Team journey](../tests/e2e/owner.spec.ts) verified role guidance and pending status before and after acceptance. Roster limits leave navigation available.
- [x] UX-008 · P1 · Done · AGENT-010 — Prioritize pending work → Dashboard lists urgent decisions and unresolved actions with counts and links.
  - Codex · 21 December 2026 · dc6fcd9 · [Pending page tests](../apps/api/test/actions.test.ts) place imminent expirations first across 102 requests, including a cancelled cursor. [Owner notices](api-contract.md#owner-notifications) link to pending and unresolved lists.
- [x] UX-009 · P0 · Done · AGENT-010 — Improve consent clarity → Users can identify effect, destination, expiry and destructive consequences before submitting.
  - Codex · 21 December 2026 · a5d061a · [Consent checks](../tests/e2e/owner.spec.ts) verify explicit agent and workspace, call count, UTC expiry, renewed agreement after scope changes and publication consequences.
- [x] UX-010 · P0 · Done · UX-005 — Handle incomplete states → Exercise slow, empty, unavailable, expired and retry paths without indefinite spinners.
  - Codex · 29 December 2026 · 7024ae1 · [Desktop and touch trials](../tests/e2e/owner.spec.ts) covered delayed loading, a 503, retry, empty state, successful setup and expired invitations.
- [x] UX-011 · P0 · Done · UX-006, UX-009 — Verify mobile usability → Complete setup and decisions at narrow widths with touch controls and no clipped content.
  - Codex · 21 December 2026 · 033d700 and 2f9249b · [Touch journeys](../tests/e2e/owner.spec.ts) passed in Chromium at 360 and 390 CSS pixels with viewport and control overflow checks. Physical devices remain a separate gate.
- [x] UX-012 · P0 · Done · UX-009 — Verify keyboard flow → Complete onboarding, dialogs and approvals by keyboard with visible focus and correct return.
  - Codex · 21 December 2026 · 2f9249b · [Keyboard journeys](../tests/e2e/owner.spec.ts) verified tab navigation, visible outlines, Space and Enter, Escape and focus return. Screen-reader testing remains open.
- [x] UX-013 · P0 · Done · UX-012 — Audit accessibility → Requires screen-reader trial. Record WCAG 2.2 AA results and fix critical journey defects.
  - Codex · 27 December 2026 · 0c38b93 · [Owner accessibility audit](owner-accessibility.md) records the signed-in Orca trial, manual review and fixes for consent scope and connection feedback. All 17 browser journeys passed.
  - Codex · 27 December 2026 · aa13928 · Orca 43.1 and Chromium 156 covered navigation, recovery help, sign-in controls and the guided demo. Fixed focus loss after decisions and verified the revocation announcement. The [keyboard test](../tests/e2e/owner.spec.ts) covers approval, rejection and revocation. Signed-in screen-reader journeys and manual WCAG review remain open.
  - Codex · 27 December 2026 · 9bbd446 and 4171a6e · Reproduced and fixed [keyboard focus loss after Escape](../tests/e2e/help.spec.ts). [Heading and theme contrast](../tests/e2e/owner.spec.ts) passed across eight combinations of page, width and color scheme. The screen-reader trial and remaining manual review are open.
  - Codex · 25 December 2026 · 3bfe417 · [Recovery contrast](account-recovery.md#browser-recovery-after-suspension) improved from 1.1:1 to 18.1:1 in light mode and measured 12.0:1 in dark mode. Automated checks covered 28 combinations. Manual contrast review and screen-reader testing remain open.
- [x] UX-014 · P0 · Done · UX-009 — Check visual accessibility → Verify contrast, reduced motion and non-color cues in every decision state.
  - Codex · 22 December 2026 · 3d2794d · [Chromium checks](../tests/e2e/owner.spec.ts) verified visible text, at least 4.5:1 contrast and stationary indicators for all ten approval states with reduced motion on desktop and narrow touch. Screen-reader verification remains under UX-013.
- [x] UX-015 · P1 · Done · UX-014 — Add dark theme → Respect system preference and user selection, repeat contrast checks in both themes.
  - Codex · 22 December 2026 · 5129bdd · [Chromium](../tests/e2e/owner.spec.ts) verified automatic changes, saved overrides and 4.5:1 or higher contrast for all ten decision states in both themes on desktop and narrow touch. [Workspace settings](owner-preview.md) cover the owner platform and demo.
- [x] UX-016 · P0 · Done · UX-010 — Measure low-resource experience → Record interaction feedback, load time and export memory on constrained devices.
  - Codex · 29 December 2026 · 7024ae1 · [Three CPU-throttled runs](RELEASE-CHECKLIST.md#constrained-export-sample) recorded median navigation of 635.8 ms, feedback of 75 ms and highest sampled JS heap of 33,967,896 bytes. The physical trial follows below.
  - Codex · 30 December 2026 · Working tree based on 6f52f4d · [Physical Android measurements](RELEASE-CHECKLIST.md#constrained-export-sample) recorded load, feedback and sampled heap on USB and Wi-Fi. Both exports verified 20,007 unique IDs. Rounded heap readings cannot establish peak allocation.
- [ ] UX-017 · P0 · Blocked · OPS-005, UX-011, UX-012 — Observe five owners → Requires volunteers. Record time to connect, approve, locate evidence and revoke unaided.
- [ ] UX-018 · P0 · Ready · UX-017 — Fix observed friction → Repeat trials until four of five succeed within the roadmap targets.
  - The [workspace recovery flow](organization-quickstart.md#troubleshooting) now separates a failed workspace load from registration and key entry. Retrying uses the existing session. Hosted routing and owner trials remain open.
- [x] UX-019 · P0 · Done · OPS-017 — Publish help and support → Provide recovery guidance, known limits and a working contact for each critical flow.
  - Codex · 22 December 2026 · 5728e7b · [Hosted help](https://onleash-pearl.vercel.app/help) returned 200 with recovery and both reporting routes. [Mobile navigation](../tests/e2e/help.spec.ts) passed.
- [x] UX-020 · P1 · Done · UX-001 — Separate developer navigation → Owner onboarding stays free of technical setup and developer examples remain discoverable.
  - Codex · 22 December 2026 · daf54b4 · [Chromium journeys](../tests/e2e/owner.spec.ts) cover Home, Workspaces, developer examples, invitation acceptance, external registration and workspace switching. All nine passed on disposable PostgreSQL.

## 10a · Evidence and analytics

- [x] DATA-001 · P0 · Done · ORG-018 — Reconcile metrics → Compare two workspaces, multiple connections, over 100 jobs, cancellations, retries and missing times.
  - Codex · 19 December 2026 · 81f07be · [Metrics reconciliation](../apps/api/test/metrics-reconciliation.test.ts) covered 120 jobs, two workspaces, retries, cancellations and missing timestamps.
- [x] DATA-002 · P1 · Done · DATA-001 — Version evaluation fixtures → Store task, evaluator and runtime versions with repeatable expected results.
  - Codex · 21 December 2026 · ad8e919 · [Versioned fixture](../apps/api/test/research-fixture-v1.ts) pins the expected digest and summary. HTTP tests include changed bytes with unchanged visible text.
- [x] DATA-003 · P1 · Done · DATA-002 — Distinguish execution and verification → Report completion, policy compliance and provider proof separately, including unknowns.
  - Codex · 21 December 2026 · a579970 · [Reconciliation](../apps/api/test/metrics-reconciliation.test.ts) distinguishes successful outcomes, matched policy records, absent proof and a receipt arriving outside the completion period.
- [x] DATA-004 · P0 · Done · DATA-001 — Exercise large exports → Record peak memory, cancellation, retry and 20,007 distinct rows over two files.
  - Codex · 19 December 2026 · e75b6f7 · [Chromium export](../tests/e2e/owner.spec.ts) reconciled 20,000 and seven distinct IDs against PostgreSQL after cancellation and retry. Sampled JS heap grew from 22,740,136 to a peak of 30,242,844 bytes at 100 ms intervals. Native allocations and intervening spikes are excluded.
- [x] DATA-005 · P1 · Done · DATA-004 — Define snapshot guarantees → Document page consistency and require stable membership for evidence-grade exports.
  - Codex · 19 December 2026 · c90483f · [Export consistency](../apps/api/src/services/agents/README.md#export-consistency) requires independent reconciliation against a stable source.
- [x] DATA-006 · P0 · Done · AGENT-006 — Validate key history → Independent verifier identifies issuing key and affected compromise periods.
  - Codex · 22 December 2026 · 586381e · [Key history](agent-platform.md#reviewing-a-historical-research-proof) matched the issuing version and tested inclusive and exclusive compromise boundaries with an independent client.
- [x] DATA-007 · P1 · Done · SEC-009 — Measure onboarding → Track aggregate completion and drop-off using approved fields and retention.
  - Codex · 22 December 2026 · 1be82cf · [First-day counts](retention.md#first-day-workspace-onboarding) passed empty, duplicate, late, revoked and expired workspace fixtures on PostgreSQL.
- [x] DATA-008 · P1 · Done · WORK-015 — Separate timing metrics → Report approval wait, execution latency, failure class and timed sample counts.
  - Codex · 21 December 2026 · ed93eaf · [Timing reconciliation](../apps/api/test/metrics-reconciliation.test.ts) separates approval and completion windows, counts retries once and checks four failure categories.
- [ ] DATA-009 · P0 · Verification · OPS-018 — Reconcile usage → Compare provider measurements with internal counters and explain discrepancies.
  - [Daily API log import](capacity.md#import-daily-api-request-counts) compares UTC request totals and probe differences without saving raw log entries. Independent usage readings remain outstanding.
  - Codex · 29 December 2026 · [Capacity tests](../scripts/capacity.test.mjs) cover offsetting differences, missing counters and pending provider reports. Actual discrepancies require independent readings and supporting evidence.

## 10b · Integrations

- [x] INT-001 · P0 · Done · GH-008 — Update API contracts → Document organization, installation, action and review boundaries with shared positive and negative fixtures.
  - Codex · 19 December 2026 · a170dea · [API contract](api-contract.md#workspace-and-action-boundaries) covers five operations with shared valid and invalid fixtures and credential boundary tests.
- [x] INT-002 · P0 · Done · INT-001 — Prepare SDK distribution → Verify a packed client in a clean consumer, document versioning and release process.
  - Codex · 19 December 2026 · 1b0427d · [SDK release rehearsal](sdk-release.md) installed the private tarball in a temporary client, compiled its declarations and checked a mocked request. No publication.
- [x] INT-003 · P0 · Done · AGENT-003 — Check MCP compatibility → Record supported client versions, pairing, status, denial and disconnect behavior.
  - Codex · 22 December 2026 · ff624d1 · [Live fixture](local-operations.md#isolated-github-and-mcp-read-trial). Verified status, denial after revocation and disconnect with the scoped client.
- [x] INT-004 · P0 · Done · INT-001 — Validate signed webhook receiver → Independent receiver accepts valid evidence and rejects altered or expired deliveries.
  - Codex · 22 December 2026 · c2822ef · [Independent receiver](organization-quickstart.md#local-webhook-trial) accepted signed evidence over loopback HTTP and rejected invalid signatures, audience, IDs and deadlines.
- [x] INT-005 · P0 · Done · INT-004, WORK-013 — Test webhook lifecycle → Duplicate events yield one effect, retries terminate and dead deliveries remain inspectable.
  - Codex · 22 December 2026 · 49f4582 · [Outbox trial](organization-quickstart.md#local-webhook-trial) verified one effect after a lost response, eight automatic attempts during an outage, redacted inspection and a single authorized retry.
- [ ] INT-006 · P0 · Blocked · INT-001, INT-002 — Run independent integration → A second developer connects an app from docs without private implementation guidance.
  - Codex · 29 December 2026 · Updated the [guide](organization-quickstart.md#check-refused-requests) for invitation IDs, refusal checks and standalone PostgreSQL. [Invitation tests](../tests/e2e/owner.spec.ts) passed desktop and touch in Chromium, Firefox and WebKit after correcting the double arrow and revoked-agent retry. The [reported hosted context 404](https://github.com/Samarth208P/onleash/pull/142) remains unverified.
  - Dhananjay Hire · 29 December 2026 · f226f87 · [Quickstart trial](quickstart-trial-2026-12-29.md) verified key rotation, both connection paths, an allowed read and an inactive denial after revocation. One connection qualified. The scripted trial consulted source and existing tests, so the unaided developer check remains open.
  - Codex · 29 December 2026 · The [local trial](organization-quickstart.md#independent-local-trial) provisions a disposable owner and managed agent. An automated Chromium rehearsal on a clean source export with PostgreSQL 17 and the compiled portal recorded one allowed read followed by an inactive denial on the same connection. Setup alone counted zero. A tester is available. Await their independent result.
  - Codex · 27 December 2026 · 845cdf4 · The [sample environment](../.env.example) now matches the event form's default read resource. Two browser rehearsals passed using the template through the portal configuration loader. The independent developer trial remains open.
  - Codex · 27 December 2026 · a75d3e8 · Corrected the [portal quickstart](organization-quickstart.md) callback hostname and workspace steps. The [browser rehearsal](../apps/web/test/platform-browser.mjs) passed consent, a protected read, denial after revocation and public repository research. A second developer still needs to follow the guide independently.
- [ ] INT-007 · P0 · Verification · INT-006, GH-012 — Verify receiver behavior → Receiver verifies receipt evidence and denies a new operation after revocation.
  - Codex · 1 January 2027 · [Approved local fixture](local-operations.md#single-approved-comment-on-1-january-2027) · The SDK verified live evidence after revocation and a fresh proposal was denied without a provider call. Independent developer verification remains open.
  - Codex · 29 December 2026 · The [workflow test](../apps/api/test/platform-workflows.test.ts) verified one simulated comment with the [SDK receiver check](../packages/sdk/README.md#check-a-comment-receipt). After owner revocation, a new request returned 403 without contacting the provider. The original receipt still matched. Independent integration and live readback remain open.
- [x] INT-008 · P1 · Done · INT-001 — Trial A2A interoperability → Exercise independent cards, timeout and cancellation. Declaration alone gives no authority.
  - Codex · 22 December 2026 · 8117245 · Four tests passed. The [HTTP fixture](../packages/a2a/test/http.test.ts) observed discovery without authority, explicit messaging and both disconnects. The [JSON-RPC fixture](../packages/a2a/test/card.test.ts) covered the second binding.
- [ ] INT-009 · P1 · Ready · INT-006 — Publish integration guide → Examples cover scoped server keys, pairing, revocation, error handling and support.

## 11 · Quality and launch

- [x] QA-001 · P0 · Done · BASE-005 — Extend browser harness → CI discovers critical journeys alongside exports and reports skipped suites.
  - Codex · 19 December 2026 · Working tree based on 13d9f74 · [Journey reporting](../tests/journey-reporter.ts) and [reporter tests](../apps/web/test/browser-coverage.test.ts) cover skipped and missing journeys. Four required Chromium journeys passed locally. Hosted CI remains unverified.
- [x] QA-002 · P0 · Done · QA-001, SAAS-001 — Automate workspace signup → Fresh account creates and switches two isolated workspaces.
  - Codex · 28 December 2026 · 332be96 · [Required signup journey](../tests/e2e/owner.spec.ts) retained both workspaces after sign-out and verified each active selection. The workspace journey checked disjoint event lists.
- [x] QA-003 · P0 · Done · QA-002, ORG-013 — Automate team lifecycle → Exercise invitations, role changes, stale sessions and removal.
  - Codex · 28 December 2026 · d9a0ccd · [Team lifecycle](../tests/e2e/owner.spec.ts) passed invitation, promotion, ownership transfer, removal and denial from the existing recipient session.
- [x] QA-004 · P0 · Done · QA-002, AGENT-004 — Automate pairing → Register, pair and grant exact consent with a controlled provider.
  - Codex · 28 December 2026 · b546767 · [Agent setup](../tests/e2e/owner.spec.ts) and [pairing](../apps/api/test/mcp-pairing.test.ts) verified registration, explicit consent, single-use exchange and rejection of unrelated grants against a controlled provider.
- [x] QA-005 · P0 · Done · QA-004, AGENT-012, AGENT-013 — Automate approval races → Reject, approve and expire requests across two browser sessions.
  - Codex · 28 December 2026 · b546767 · [Keyboard and touch races](../tests/e2e/owner.spec.ts) converged on one decision. Both late requests returned 409 after the expiry sweep and both sessions displayed expiry.
- [x] QA-006 · P0 · Done · QA-005, GH-010 — Automate publication → Controlled provider sees one exact comment and the receipt matches.
  - Codex · 28 December 2026 · b546767 · [Publication test](../apps/api/test/actions.test.ts) observed exactly one revised comment with its marker and matched the stored digest, receipt ID and issue URL after read-back.
- [x] QA-007 · P0 · Done · QA-006, AGENT-008 — Automate revocation → New work is denied after pause, revocation or disablement.
  - Codex · 28 December 2026 · b546767 · [Action controls](../apps/api/test/actions.test.ts) denied new submissions after pause or revocation and cancelled approved work. [Workflow tests](../apps/api/test/platform-workflows.test.ts) denied work for disabled agents.
- [x] QA-008 · P0 · Done · QA-002, AUTH-013, AGENT-007 — Automate recovery → Recover credentials and rotate a disposable key while preserving evidence.
  - Codex · 28 December 2026 · b546767 · [Recovery](../apps/api/test/recovery.test.ts) required a separate enrolled credential. [Key rotation](../apps/api/test/platform-workflows.test.ts) preserved prior keys and audit evidence and denied old grants.
- [x] QA-009 · P0 · Done · QA-003, ORG-018 — Automate tenant isolation → Parallel browser contexts cannot read unrelated resources or use stale workspace data.
  - Codex · 28 December 2026 · d9a0ccd · [Browser isolation](../tests/e2e/owner.spec.ts) verified concurrent roster access returned 200 and 404, promotion allowed access and removal restored denial. Delayed workspace data could not replace the newer selection.
- [x] QA-010 · P0 · Done · SAAS-003 — Race quotas → Race workspace creation against ownership transfer, simultaneous invitation acceptance and parallel action claims at each cap. Reserve exactly the permitted quantity.
  - Codex · 21 December 2026 · 0a238c8 · [Concurrent reservations](../apps/api/test/platform-workflows.test.ts) cover creation versus transfer, duplicate invitation acceptance and proposal caps. [Daily slots](../apps/api/test/plan.test.ts) cover competing execution claims and idempotent retries.
- [x] QA-011 · P0 · Done · WORK-008, WORK-009, WORK-017 — Automate resilience → Provider outage, lost acknowledgement, restart and expired backlog preserve safe outcomes.
  - Codex · 28 December 2026 · 567d219 · [Action regression suite](../apps/api/test/actions.test.ts) passed with simulated 503s, lost acknowledgement, process termination and a 60-item expired backlog. No live dispatch.
- [x] QA-012 · P0 · Done · ORG-019 — Test upgrades → Supported starting versions migrate with expected counts and ownership.
  - Codex · 19 December 2026 · 05ec433 · [Migration tests](../apps/api/test/migrations.test.ts) cover initial version 1 and populated versions 11, 15, 16 and 27 through 28. Replaying startup preserves owner mappings, existing member roles and per-workspace event counts.
- [x] QA-013 · P0 · Done · QA-005, UX-011 — Add browser coverage → Core journeys pass in Chromium, Firefox and WebKit including a mobile viewport.
  - Codex · 29 December 2026 · 7024ae1 · [Three-browser CI](RELEASE-CHECKLIST.md#owner-journeys-in-three-browsers) passed 19 Chromium, 18 Firefox and 18 WebKit journeys including narrow touch setup and decisions.
- [x] QA-014 · P0 · Done · UX-012, UX-014 — Add accessibility tests → Automate focus, labels and common accessibility regressions alongside manual checks.
  - Codex · 22 December 2026 · 4178441 · [Owner journeys](../tests/e2e/owner.spec.ts) verified accessible names for visible controls, focus inside and after the event dialog, and keyboard navigation. Five targeted journeys passed alongside the UX-014 decision checks. Manual screen-reader coverage remains open.
- [x] QA-015 · P0 · Done · QA-007, QA-008, QA-009, QA-010, QA-011, QA-012, QA-013, QA-014 — Run release CI → Attach exact SHA and required jobs with zero unexpected skips or failures.
  - Codex · 29 December 2026 · 7024ae1 · [Backend CI](https://github.com/Samarth208P/onleash/actions/runs/52340600965) passed all required steps. [Release record](RELEASE-CHECKLIST.md#owner-journeys-in-three-browsers) includes the exact SHA and expected exclusions.
- [ ] QA-016 · P0 · Verification · OPS-019 — Record performance baseline → Document traffic mix, percentiles, error rates and supported capacity.
  - 1 January 2027 · [Local baseline](capacity.md#low-usage-trial-on-1-january-2027) recorded zero unexpected responses and a worst wave p95 of 2,331 ms. Hosted capacity remains open.
  - 30 December 2026 · [Mixed traffic](capacity.md#competing-queues-on-30-december-2026) returned 304 expected responses. Worst wave p95 rose from 1,608 ms to 25,755 ms when doubling the rate. Supported capacity remains open.
  - 30 December 2026 · The [local baseline](RELEASE-CHECKLIST.md#migration-0046-readiness-review) recorded 122 expected responses and wave approval-to-verification p95 up to 1,609 ms. Production capacity remains unknown.
  - Codex · 29 December 2026 · 10c09dd · [Sustained action baseline](capacity.md#sustained-local-action-traffic) recorded 183 expected HTTP outcomes and wave proposal p95 up to 25.4 ms. This covers local simulated traffic only.
  - Codex · 29 December 2026 · 807ec87 · [Local measurements](capacity.md#local-results-on-29-december-2026) cover request and receipt percentiles, automated approvals and 93 expected HTTP outcomes. Supported hosted capacity remains unmeasured.
- [ ] QA-017 · P0 · Blocked · QA-015, QA-016, OPS-015, OPS-010 — Rehearse release → Use the local release build. Capture alert, canary, stop, recovery and rollback timings.
  - 1 January 2027 · [Local process rollback](local-operations.md#local-rollback-drill) measured API startup, same-address switching, canary, alert, stop and recovery. Repeat with final artifacts after QA-016.
- [x] QA-018 · P0 · Done · UX-019, INT-001 — Finalize support documentation → Public onboarding, known limits, API reference and escalation routes agree.
  - Codex · 22 December 2026 · 5728e7b · [Support routes](support.md), [onboarding](organization-quickstart.md) and [API reference](api-contract.md) aligned. GitHub Issues and private reporting enabled.
- [ ] QA-019 · P0 · Verification · QA-017, QA-018, OPS-016 — Review release candidate → Require every P0 task except QA-019 and QA-020 Done. Verify environment targets, migration compatibility, evidence and rollback owner.
- [ ] QA-020 · P0 · Blocked · QA-019 — Open free registration → Requires all mandatory gates and explicit deployment approval. Smoke-test signup and revoke after canary.
  - 1 January 2027 · The owner requested [public workspace registration](vercel-deployment.md#public-workspace-preview-on-1-january-2027) before QA-019. Registration is already open on the candidate. Full release review and the signup and revocation canary remain outstanding.
  - 31 December 2026 · [Closed deployment](vercel-deployment.md#closed-public-candidate-on-31-december-2026) · The public sample demo and anonymous checks passed. Registration and live dispatch remain closed.
  - 31 December 2026 · [Registration control](../apps/api/src/capacity.ts) defaults to closed on the hosted candidate. Tests verified new account, organization and agent denials with existing account sign-in preserved. No promotion or public opening.

## 12 · Future options

- [ ] FUT-001 · P2 · Ready · QA-020 — Support multiple installations → Choose per-connection binding and verify independent removal.
  - Approved for advance implementation. [Multiple installation slots](connected-workflows.md#multiple-github-installations) passed local independent removal and replacement checks under GH-015. Live trials and launch acceptance remain open.
- [ ] FUT-002 · P2 · Ready · QA-020 — Explore team-owned agents → Separate consent model reviewed before any delegated approval.
  - Owner approved advance design work. The [consent proposal](team-agent-consent.md) awaits independent review. Delegated authority remains disabled.
- [ ] FUT-003 · P2 · Ready · QA-020 — Add custom roles → Demonstrate default-deny permission changes and audit history.
  - Approved for implementation before launch. [Custom member roles](connected-workflows.md#custom-member-roles) remain off by default. [PostgreSQL tests](../apps/api/test/platform-workflows.test.ts) cover owner-only changes, foreign role rejection, existing sessions, stale revisions, deletion and before/after history.
- [ ] FUT-004 · P2 · Ready · QA-020 — Add integrations → Choose by measured demand and verify scope, receipts and revocation.
- [ ] FUT-005 · P2 · Ready · QA-020 — Add external notifications → Opt-in delivery, redaction, preferences and unsubscribe verified.
  - Owner approved implementation ahead of launch. [Daily limit notifications](workspace-notifications.md) passed [local tests](../apps/api/test/platform-workflows.test.ts) for opt-in, stale destination rejection, redacted payloads, duplicate reservations and cancellation on unsubscribe. The receiver was mocked. Live delivery remains unverified.
- [ ] FUT-006 · P2 · Ready · QA-020 — Expand analytics → Verify tenant-scoped trends, privacy and aggregate coverage.
  - Owner approved implementation ahead of launch. The [opt-in usage chart](organization-quickstart.md#workspace-usage-trends) remains off by default. [Local API tests](../apps/api/test/platform-workflows.test.ts) verify the seven-day window, empty days, exclusion of other tenants, member denial and an aggregate-only response. Launch acceptance remains deferred.
- [ ] FUT-007 · P2 · Ready · SAAS-013, QA-020 — Explore subscriptions → Approve costs and test plan changes and billing reconciliation in a sandbox.
- [ ] FUT-008 · P2 · Ready · QA-020 — Evaluate SSO and verification → Verify organization control, provisioning and deprovisioning.
- [ ] FUT-009 · P2 · Ready · INT-003, QA-020 — Support remote MCP → Exercise client authorization, renewal and revocation in compatibility trials.
- [ ] FUT-010 · P3 · Ready · QA-020 — Verify public identities → Confirm current ownership and separate discovery metadata from authority.
- [ ] FUT-011 · P3 · Ready · FUT-010 — Rehearse portable key recovery → Restore disposable operational identity on an independent device.
- [ ] FUT-012 · P3 · Ready · FUT-010 — Collect publication consent → Display exact metadata and bind separate approval to intended public record.
- [ ] FUT-013 · P3 · Ready · FUT-012 — Rehearse testnet transfer → Independent receiver observes ownership change and stale access denial.
- [ ] FUT-014 · P3 · Ready · FUT-011 — Improve transaction recovery → Reconcile journal, fees, replacement, reorganizations and signer rotation on testnet.
- [ ] FUT-015 · P3 · Ready · FUT-013, FUT-014 — Evaluate owner-signed testnet transfers → Show decoded effect, recipient, network, fee and settlement with disposable assets.
- [ ] FUT-016 · P3 · Ready · FUT-015 — Review owner-signed real funds → Require independent security, legal, incident and funding reviews before separate authorization.
- [ ] FUT-017 · P3 · Ready · FUT-016 — Review constrained autonomous budgets → Independently demonstrate expiring account-enforced limits and offline revocation before any activation.

## Audit reconciliation

The [original audit](project-audit-2026-12-18.md) preserves historical findings. Its remediation log records changes in [PR 50](https://github.com/Samarth208P/onleash/pull/50), [PR 51](https://github.com/Samarth208P/onleash/pull/51), [PR 52](https://github.com/Samarth208P/onleash/pull/52) and [PR 53](https://github.com/Samarth208P/onleash/pull/53). Each row separates local remediation from outstanding work. The [production review](production-readiness-2026-12-18.md) covers the later snapshot. Its single-organization pilot recommendation was superseded by the [launch decision](DECISIONS.md).

| Original IDs | Evidence already available | Remaining check |
| --- | --- | --- |
| H01 H02 H03 M19 M20 M21 M22 M23 | Dependency changes and CI advisory gates in PR 50, follow-up connector upgrade and clean scans | BASE-004, BASE-011, SEC-014 |
| H04 M04 M05 M06 M07 | PR 51 added paging, capacity checks and tracked status polling | AGENT-014, QA-009, QA-010 |
| M01 M02 M03 L01 L02 L03 L04 L05 L06 L07 L08 L09 L11 L12 | PRs 51 and 53 covered redaction, paging, cancellation, UTC intervals, 20,000 rows plus seven and memory sampling | DATA-004, DATA-005, UX-016 |
| M08 M09 M10 Q03 | Bounded provider response and paginated recovery fixtures in PRs 50 and 52 | GH-011, GH-012, GH-013, GH-014 |
| M11 M12 L16 L17 L18 | SDK schema, status identity and bridge changes in the remediation log | INT-001, INT-002, INT-003 |
| M13 M24 Q04 | Frame policy, upload exclusions and address fixtures in PRs 50 and 52 | SEC-006, SEC-008 |
| M14 L19 L20 L24 L25 | CI browser job, scope notice, database command and Markdown link check | BASE-005, QA-001, QA-015 |
| M15 M16 M17 M18 L10 L13 L14 L15 | PR 51 improved metric coverage, partial errors, retry, expiry and credential display | DATA-001, AGENT-013, UX-010 |
| L21 L22 L23 Q02 | Pinned images, dependency cleanup and documented connector exceptions | BASE-011, BASE-012 |
| L26 L27 Q01 | Batched list reads, safe worker diagnostics and migration 0011 local index measurements | OPS-004, OPS-007, OPS-019 |
| Q05 | Local privilege fixtures and hosted grant query correction in [PR 55](https://github.com/Samarth208P/onleash/pull/55) | SEC-003, ORG-020 |
| Q06 | Loopback A2A tests cover cancellation, deadlines, redirect refusal and bounded responses | INT-008 |

### Baseline evidence

The [18 December review](production-readiness-2026-12-18.md) at `2557b9a` included an existing homepage edit. Build, type checks, lint, two advisory scans, compiled smoke, 11 contract tests and one Chromium export scenario passed. The default run passed 337 Vitest cases with 93 skips. A separate database run passed 241 overlapping cases on PostgreSQL 19. Do not add the totals. The local formatting gate failed on 230 files. LF-normalized checks passed for 310 supported tracked files. The fresh checkout below supersedes the earlier formatting and database limitations.

**18 December follow-up** — An isolated LF clone of `2557b9a` passed frozen installation and `pnpm check` using Node 22.23.5 and pnpm 11.9.0. The first pass caught temporary Compose fixtures, which were moved outside the clone before rerunning. In the main working tree a separate disposable instance of the pinned PostgreSQL 17 image passed `pnpm test` with 52 of 52 Vitest files and 430 of 430 cases, `pnpm test:smoke` and one `pnpm test:e2e` Chromium scenario. The test database was stopped and removed. Production remains unverified.

**Docker drill · 18 December** — Built the owner image from the clean clone in a separate Compose project with alternate loopback ports and external actions disabled. The owner browser test passed. PostgreSQL, API, runtime, worker and web were healthy before and after a complete stop and restart. Both fixture agents persisted. The local role and queue checks reported schema 11 and zero alerts. Of 60 readiness requests, zero failed, with median 6 ms and p95 23 ms. This measures readiness only. The encrypted local restore drill matched ledger checksums and entity counts. Hosted recovery, signing material recovery and peak workload testing remain open. Removed the isolated test services, volumes and image afterward.

**Workspace upgrade · 18 December** — Applied migrations 0011 and 0012 to the local Docker owner stack after an encrypted backup and restore rehearsal. Compared pre-upgrade and live rows for all 14 ownership records, 15 organizations, 31 agents, 12 connections, zero jobs, two receipts and three decisions. All matched. Confirmed 14 owner memberships with original timestamps. The other organization remains provisioned separately. Tests on isolated PostgreSQL 17.12 passed with 431 Vitest cases, compiled smoke and two Chromium scenarios. Type checks, production builds, lint and formatting of touched source passed. All five owner services were healthy and 60 readiness checks returned zero errors. This was a local upgrade only.

**Workspace roles · 18 December** — On isolated PostgreSQL 17.12, 447 Vitest cases across 53 files, compiled smoke and both Chromium scenarios passed. Coverage includes membership removal, demotion, workspace switching, role-specific controls and personal approval authority. The isolated Docker browser check passed. Activated the tested image on the local owner stack. Five services were healthy, 60 readiness requests returned zero errors with p95 26 ms, and an unauthenticated workspace context request returned 401. Team invitations and role management still require implementation.

**Team administration · 18 December** — [Migration 0013](../apps/api/migrations/0013_workspace_teams.sql) adds invitations and append-only team history. Applied locally after an encrypted backup and verified restore. All 14 owner memberships remained. Five services were healthy and 60 readiness requests returned zero errors with p95 22 ms. On isolated PostgreSQL 17.12 all 450 Vitest cases, compiled smoke and both Chromium scenarios passed. The browser run included a second account accepting a private link, promotion and removal, and a delayed refresh across tabs. Build, type checks, lint and touched source formatting passed. Dispatch revocation, ownership transfer and a user-facing audit log remain open.

**Member removal and history · 18 December** — [Migration 0014](../apps/api/migrations/0014_workspace_revocations.sql) followed an encrypted local backup and restore check. Counts matched across the upgrade for 14 memberships, 31 agents, 12 connections, two receipts and zero jobs. All five services were healthy. All 60 readiness requests succeeded with p95 22 ms. On isolated PostgreSQL 17.12, 457 Vitest cases, compiled smoke and both Chromium scenarios passed. Tests included concurrent connection creation and removal, migration of prior removals, blocked reconnection, late results, GitHub preflight with a simulated provider, audit pagination and tenant isolation. Build, type checks, lint and touched source formatting passed. No live provider writes or hosted rollout.

**Ownership and archival · 18 December** — Applied [migration 0015](../apps/api/migrations/0015_workspace_transfers.sql) to local Docker after an encrypted backup and verified restore. Counts matched for 14 memberships, 31 agents, 12 connections, two receipts and zero jobs. No local workspaces were transferred or archived. Five services were healthy and 60 readiness checks succeeded with p95 21 ms. On isolated PostgreSQL 17.12 all 462 Vitest cases, compiled smoke and three Chromium scenarios passed. Coverage includes fresh proof, concurrent acceptance and creation, key invalidation, a two-account handoff, renaming, archive confirmation, blocked jobs and webhooks, and owner-only archive history. The browser archive scenario runs independently to stay within the existing account limit. Build, type checks, lint and formatting of touched source passed. Hosted verification remains open.

**Tenant isolation · 18 December** — [Migration 0016](../apps/api/migrations/0016_tenant_boundaries.sql) enforces tenant and agent relationships. The [matrix and drill](tenant-isolation.md) cover ORG-017 through ORG-020. Isolated upgrades from 11 and 15 preserved the fixture checksums, rejected the older ledger reader and passed compatible rollback reads with dispatch disabled. The restricted-login concurrency test passed, including concurrent denials of evidence changes. All 463 Vitest cases in 54 files, compiled smoke, three Chromium scenarios, type checks and lint passed. After a verified encrypted backup, local Docker upgraded from 15 to 16. Counts matched for 14 memberships, 31 agents, 12 connections, two receipts and zero jobs. A second restore check passed. Five services were healthy. All 60 readiness requests succeeded with p95 20 ms. Hosted recovery, independent security review and separate GitHub installations remain open.

The [owner preview](owner-preview.md) and [architecture](architecture/README.md) establish the starting point. Profiles, pairing, signing, approvals, rotation and exports already exist. Review their acceptance tasks before rebuilding them. The local execution and vision drafts informed this inventory. Their proposed owners, historical effort estimates and service allowances are not current commitments.
