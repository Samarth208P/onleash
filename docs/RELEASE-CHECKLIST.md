# Production release checklist

**HOLD · Owner preview.** Free self-service signup is the target. No release candidate has qualified yet. [Tracker](TRACKER.md) · [Roadmap](ROADMAP.md) · [Decisions](DECISIONS.md)

**Migration 0046 rollout.** Review the [connection backfill](connected-workflows.md#multiple-github-installations) and plan fresh invitations for any unmatched GitHub grants. Stop earlier API and worker processes before migrating. Apply all migrations through 0046 and refresh role grants even when notifications are disabled. Use a rollback build compatible with ledger 0046. Keep [notification routes](workspace-notifications.md) unset until authorized. Hosted rollout remains pending.

Copy this checklist for each candidate. Treat missing evidence as open. Link sanitized results next to each checked gate with date, reviewer and exact candidate revision. Local evidence from the [audit](production-readiness-2026-12-18.md) is a starting point only.

| Candidate record | Value |
| --- | --- |
| Release, commit and image digests | Pending |
| Schema version, rollback build and migration owner | Pending |
| Rollout owner, canary cohort, stop conditions and observed result | Pending |
| Environment, allowed origins and release contact | Pending |
| Seven-day expiry for every backup copy | **HOLD** · [Neon retains internal file versions for 30 days](retention.md#recovery-copy-inventory). Require written evidence covering the selected service or a verified compliant replacement. |
| Measured capacity and configured free limits | [Continuous worker exceeds free limits](capacity.md#free-hosting-review). Measurements pending |
| Agreed recovery time and data-loss objectives | Pending |
| Test artifacts, skipped checks and exception owners | Pending |
| On-call primary, backup and go/no-go decision | Pending |

## Release records

### Authentication limits through a web server

29 December 2026 · Codex · AUTH-012 partial evidence at da1243e. The API-wide limiter originally missed synchronously registered routes. The regression test observed HTTP 200 on request 121. After registering routes after the limiter, the same test received 429 across a combination of web and direct requests while another source received 200.

With disposable PostgreSQL, two owners created separate workspaces via one simulated web peer. After exhausting the first source and then the first account from another source, the second owner could still sign in and list only their own workspace. Local tests also checked route, method, expiry and environment separation for [source proofs](account-recovery.md#vercel-web-and-api-rate-limits). The compiled API smoke passed. The browser suite now runs ownership transfer and workspace switching separately, with both required and the production request ceiling unchanged. No hosted credential was provisioned. Confirm actual edge addresses and isolation in staging before closing AUTH-012.

### Owner journeys in three browsers

29 December 2026 · Codex · UX-005, UX-010, QA-013 and QA-015. [Backend CI run 52340600965](https://github.com/Samarth208P/onleash/actions/runs/52340600965) passed on main at `7024ae128c9afe2baffec06c66b4b8e87364a7a9`. The backend job completed all required steps, including release guards, audits, package checks, PostgreSQL tests, builds, compiled smoke, browser suites and 13 contract tests. The scope warning job only runs outside the public upstream. Vitest reported 729 passes and one expected opt-in live GitHub repository read excluded without ONLEASH_READ_FIXTURE.

All 55 browser tests passed with zero skips. Chromium ran 19, Firefox and WebKit each ran 18. Only Chromium exercises the virtual passkey device. All three covered desktop keyboard and 360 × 800 touch workflows, including delayed invitations, a failed request and retry, empty agent lists, resuming without retaining consent, expired invitations and concurrent approval decisions. The [owner tests](../tests/e2e/owner.spec.ts) also verify wallet recovery clears a failed GitHub login message while Settings still reports a failed link. The GitHub provider in these tests is simulated. See the separate real sign-in record below.

### Constrained export sample

29 December 2026 · Codex · UX-016 partial evidence. The [export profile](../apps/web/README.md) ran three times in sequence on Windows using the 7024ae1 release build, loopback PostgreSQL 17.12 and Chromium with a fourfold CPU slowdown. All three runs verified both JSON parts against all 20,007 database IDs. Each run also exercised CSV feedback, cancellation and retry.

| Run | Navigation load (ms) | CSV click to visible stop control (ms) | Baseline JS heap (bytes) | Highest sampled JS heap (bytes) |
| --- | ---: | ---: | ---: | ---: |
| 1 | 635.8 | 75.0 | 24,541,360 | 30,073,148 |
| 2 | 634.7 | 47.2 | 20,595,776 | 33,967,896 |
| 3 | 761.0 | 81.4 | 23,240,724 | 30,664,204 |

Navigation timing covers the initial platform document. Feedback includes browser automation overhead. Heap sampling during JSON downloads can miss brief peaks and excludes native memory. Repeat on a constrained device with its normal network and record device, OS, browser and memory before closing UX-016.

### GitHub sign-in and workspace checks

28 December 2026 · AUTH-001 · Local release build from a9e45e7 with the browser test at 332be96. A fresh, loopback-only PostgreSQL database started with zero accounts. The operator completed two real GitHub OAuth flows. Both starts and both callbacks returned 200 at the API. The first created one GitHub-only account. The session count dropped to zero after sign-out and returned to one on the second sign-in. Both successful callbacks resolved to the same account. No wallet or repository grant was required. The local servers stopped and the disposable database was removed. The trial did not exercise hosted ingress or hosted callback registration.

28 December 2026 · SAAS-001 and QA-002 through QA-009 · The separate [automated signup journey](../tests/e2e/owner.spec.ts) used a controlled provider and created two workspaces through the UI. All 19 Chromium journeys passed at b546767 with no skips, including keyboard and touch decisions that arrived after expiry. At d9a0ccd the extended team journey also passed with a direct roster request from each browser session before invitation, after promotion and after removal. The [action](../apps/api/test/actions.test.ts), [pairing](../apps/api/test/mcp-pairing.test.ts), [workflow](../apps/api/test/platform-workflows.test.ts) and [recovery](../apps/api/test/recovery.test.ts) suites passed 123 tests on disposable PostgreSQL. The opt-in live repository read was skipped. No GitHub comment was published. Independent live installation and release gates remain open.

### Operations and earlier checks

28 December 2026 · Codex · OPS-011 and OPS-012 at cbd5e83. Two [scheduled local captures](local-operations.md#monitor-recurring-backups) passed scratch and stored restores. The [offline credential rehearsal](credential-inventory.md#offline-recovery-rehearsal) passed both role logins and verified signing and runtime material. No persistent schedule was installed. Hosted recovery and independent custody remain open.

28 December 2026 · Codex · OPS-011 at 3ddaa07. A [one-time scheduled backup](local-operations.md#scheduled-backup-rehearsal) passed stored restore, access checks and expiry preview. Five backup writer tests and two expiry tests passed. The schedule was removed. Recurring and off-device coverage remain open.

28 December 2026 · Codex · AGENT-007 and SEC-015. [Disposable recovery drills](incident-response.md#agent-signing-recovery) passed for external key loss, two affected managed agents, replacement consent and compromised evidence intervals. No live key rotation.

28 December 2026 · Codex · 4bf48a9. BASE-009 and SEC-004 passed for the [isolated candidate](environment-boundaries.md#verified-boundaries-on-28-december-2026). Both protected diagnostic roles matched the expected ledger and privileges. Temporary deployments and automation secrets were removed. SEC-005 documents [credential custody](credential-inventory.md). SEC-013 passed [tenant fixtures](tenant-isolation.md#automated-checks) in the API suite with 412 passes and one opt-in provider read skipped. Live provider registration, deployed stack checks, disaster recovery and independent review remain release requirements.

28 December 2026 - Codex, BASE-009 at b35f3c2. [Both protected staging probes](staging-approval.md#runtime-result) verified service identities and 42 migrations. Cleanup passed. Production candidate runtime, backup isolation and provider registrations remain open.

27 December 2026 - Codex, AUTH-012 at c4ba78e. All 39 platform, account, recovery, Netlify and privilege tests passed on disposable PostgreSQL 17. [Sign-in limits](account-recovery.md#sign-in-limits) still require hosted ingress and workspace isolation checks.

27 December 2026 · Codex · Local development build at 5984056. The project checks, 54 Node tests, 683 Vitest tests, compiled API smoke test and all 17 browser journeys passed. The opt-in GitHub read test passed separately. After the test fixes in 7ff5728, the [demo](../apps/web/test/check-demo.mjs) passed in both light and dark mode. The [Docker owner journey](../apps/web/test/docker-owner.mjs) passed with a simulated owner and virtual passkey. All five local services were healthy and the local check reported no alerts. Physical wallet and hosted staging checks remain open.

27 December 2026 · Codex · BASE-009 at b4405f7. The [grant regression](../apps/api/test/privileges.test.ts) reproduced unexpected ownership passing service verification. The corrected check passed all six targeted binding and privilege tests. A separate [local rehearsal](staging-approval.md#preflight-result) used distinct PostgreSQL 17 logins, exercised a successful result and rejected swapped roles and later ownership changes. No hosted credentials were changed.

27 December 2026 · Codex · BASE-009 at ed5855f. Both 171-file staging packages matched fresh exports byte for byte. The owner approved the two temporary checks and cleanup at zero cost. Both projects had empty Preview scopes. [Staging preflight](staging-approval.md#preflight-result) stopped before any deployment or settings change. No hosted cleanup was needed.

27 December 2026 · Codex · BASE-009 preparation at a2963ad and b0cad18. Both [probe packages](staging-approval.md) installed offline from the frozen lockfile and built separately. Each loaded 42 migrations locally. GET and unauthenticated POST returned 404, and an invalid database target returned 503 without diagnostics. All 27 environment tests passed. The successful response used a test double. Hosted authentication, quota, valid database bindings and cleanup remain unverified.

27 December 2026 · Codex · BASE-009 at ef5a0f9. Reproduced a preview declaration accepted for HTTP on 127.0.0.2 despite the API and portal rejecting that host. The [boundary regression](../scripts/environment.test.mjs) now covers alternative loopback addresses, localhost subdomains and trailing dots. All 24 environment tests passed. Both the synthetic and private candidate inventories passed declaration checks. No hosted changes were made.

27 December 2026 · Codex · INT-006 preparation at 845cdf4. The [browser trial](../apps/web/test/platform-browser.mjs) caught the sample resource mismatch before correction. It now loads a temporary copy of the root template, supplies disposable credentials and test origins, and compares the role, permission and resource with the event form. The trial runs each research job explicitly after observing the queued state so an embedded worker cannot finish before the assertion. Two consecutive full runs and all 24 environment checks passed. This trial uses automated event provisioning.

27 December 2026 · Codex · INT-006 preparation at a75d3e8. Built the sample portal and ran the [platform browser trial](../apps/web/test/platform-browser.mjs) with disposable PostgreSQL 17. The trial used loopback ports 3290–3294 and verified the generated portal origin. The first protected read succeeded and a repeat after revocation returned an inactive denial. Workspace creation, key rotation, mobile layouts, two public research jobs, revoked result denial and API outage handling passed. The trial used the current public repository name because the former name redirects. The harness provisions its own event and credentials. Independent onboarding from the [quickstart](organization-quickstart.md) remains unverified.

27 December 2026 · Codex · UX-013 at 0c38b93. The [owner accessibility audit](owner-accessibility.md) records signed-in and public journeys, selected WCAG 2.2 AA findings and trial limits. Orca announced the consent scope and connection result after remediation. All 17 required browser journeys and 94 web tests passed.

27 December 2026 · Codex · UX-013 at aa13928. Ran Orca 43.1 with Chromium 156 in an isolated Debian virtual display and reviewed its speech output log. No desktop audio was captured. On Help, expand the menu with Enter, Tab into it, press Escape and confirm focus returns to Open menu. Tab to the recovery disclosure and toggle it with Space. On the platform, check the sign-in controls and expand the wallet disclosure. In the guided demo, approve once, open the sample receipt and revoke access. Before the fix, approval and revocation left focus on the document body. Both now focus the Activity heading. Orca reported the simulated approval, receipt and a single revocation notice. All eight targeted browser tests, the separate Orca trial and 94 web tests passed. Signed-in owner coverage and manual WCAG review remain open.

27 December 2026 · Codex · Local verification at ab2594c. The first run on a 16-thread Windows host had five test timeouts and one statement timeout. With database suites limited to three workers, the standard test command passed 51 Node tests and 683 Vitest tests across 81 files on fresh PostgreSQL 17. The opt-in GitHub read passed separately with one installation. The compiled API smoke test and all 16 Chromium journeys passed with no browser skips. These runs used a disposable local database. The feature branch push did not trigger hosted CI.

27 December 2026 · Codex · UX-013 at 9bbd446 and 4171a6e. Escape returned focus to the menu button and Tab continued to Open platform at 375 and 1440 pixels. Chromium measured heading contrast of 16.9:1 in light mode and 15.8:1 in dark mode on the signed-out platform and demo at 360 and 1280 pixels. The theme icon on narrow screens and select text on wide screens measured 16.7:1 against the control background. All seven targeted browser tests passed. These checks cover selected elements only. No desktop audio was recorded or screen reader run.

27 December 2026 · Codex · AUTH-011 at 9080199. Verified [case handling](account-recovery.md#confirmed-provider-suspension), pending callbacks, alternate proof and session isolation on disposable PostgreSQL 17. All 23 account, recovery, permission and migration tests passed. Chromium passed provider recovery and passkey retirement. No live identity was suspended.

27 December 2026 · Codex · Reviewed backup handling and hosted declarations at 69652c2 and b4f2516. Both partial-write failures reproduced before the fix. Five backup writer tests, the candidate declaration check, 51 Node tests including the writer tests, and 14 Chromium journeys passed. The GitHub suspension signal was simulated. A separate live read passed against the single dedicated installation. [Recovery copy evidence](retention.md#recovery-copy-inventory) remains incomplete.

27 December 2026 · Codex · At c31beb1 all 81 Vitest files passed on fresh PostgreSQL 17 (683 tests plus the separately run live read). Repeated migration and truncation runs on Windows left over 100,000 files in the disposable database directory. The queue report exceeded its five-second statement limit there. The [workflow tests](../apps/api/test/platform-workflows.test.ts) now enforce the operator limit per snapshot and allow time for multiple snapshots before teardown. The production query and its limit are unchanged. After a clean restart the original disposable database had 327 files and all five affected tests passed.

25 December 2026 · Antigravity · SEC-010 at 58072d8. Following owner approval and a verified scratch restore of the fresh ledger 0016 archive, retired all five overdue 18 December legacy pairs (ledgers 0010 and 0012–0015, key first then archive). Both local inventories report 1 retained and 0 legacy, expired, invalid, missing or unexpected entries. See [legacy capture review](retention.md#legacy-capture-review). Off-device copies and hosted provider deletion timelines remain open.

25 December 2026 · Codex · SEC-010 at fa3987b. The [candidate recovery review](retention.md#recovery-copy-inventory) found six hours of branch history and no snapshots or schedule. Independent recovery remains open.

25 December 2026 · Codex · SEC-010 at d205c1d. [Local backup isolation](retention.md#local-archive-expiry) passed both fixture tests and a Docker rehearsal. The operator retired one overdue development backup and key. Independent copies and provider deletion timelines remain unverified.

25 December 2026 · Codex · BASE-009 at 2710662. Both hosted environments passed [service binding checks](environment-boundaries.md#verify-a-service-database-binding) for separate API and worker roles against all 42 shipped migrations. These were unpromoted builds.

25 December 2026 · Codex · BASE-009 at c95389b. The [separate candidate](environment-boundaries.md#production-candidate) passed ledger 0042 and configuration checks for four services. No production target was promoted. Running service checks, provider registration and independent recovery remain open.

25 December 2026 · Codex · SEC-010 at 522bbca. The [historical Supabase dashboard](retention.md#recovery-copy-inventory) showed no project backups and no point-in-time recovery. Verify a separate recovery source before changing the historical database.

25 December 2026 · Codex · SEC-010 at 522bbca. The [staging console review](retention.md#recovery-copy-inventory) found six hours of branch history and no snapshots or schedule. Provider deletion and off-device copies still need evidence.

25 December 2026 · Codex · SEC-010 at 93cbd01. [Legacy age checks](local-operations.md#legacy-restore-verification) passed on a disposable archive. This verifies restore eligibility only. Independent copy expiry and retirement remain open.

25 December 2026 · Codex · GH-015 at 19a2b68. [Queued removal](local-operations.md#installation-removal-rehearsal) passed with a simulated provider. The live read verified one installation. Independent live removal remains open.

25 December 2026 · Codex · UX-013 at 3bfe417. [Sign-in notice contrast](account-recovery.md#browser-recovery-after-suspension) passed in both themes. Manual review remains open.

25 December 2026 · Codex · AUTH-011 at e998d36. [Browser recovery](account-recovery.md#browser-recovery-after-suspension) passed with simulated GitHub responses and a disposable wallet. Trusted live provider confirmation remains open.

24 December 2026 · Codex · BASE-009 at ff683c6. [Staging builds](environment-boundaries.md#staging-project-bindings) verified the isolated database endpoint and both restricted service logins at ledger 0042. Runtime and historical production checks remain open.

24 December 2026 · Codex · BASE-009 at bfe3a97. [Staging ledger 0042](environment-boundaries.md#staging-ledger-0042) passed rollback, restricted request replay, migration replay and readiness. Verify deployed service identities and production separation before closing the gate.

24 December 2026 · Codex · SEC-010 at a93234f passed refresh replay and cleanup tests. The [recovery inventory](retention.md#recovery-copy-inventory) leaves hosted retention, independent copies and one unattached local volume unresolved.

24 December 2026 · Codex · SEC-010 at 4b36fcb. [Header review](retention.md#legacy-capture-review) dated all six legacy dumps. One exceeded seven days. Hold review, independent recovery and hosted expiry remain open.

24 December 2026 · Codex · def76fa. The combined application passed 673 tests across 80 files. The one skipped live GitHub read test passed separately against the selected private fixture. The [ledger 0041 rollback drill](tenant-isolation.md#ledger-0041-rehearsal) at da6220c passed upgrades from 11 and 15 and rejected a stale candidate. [Local backup checks](retention.md#local-archive-expiry) leave six undated legacy pairs for review.

24 December 2026 · Codex · SEC-010. Account closure at a399150 passed 115 tests. Migration 0041 at c306225 passed 108 tests across recovery, controls, migrations and grants. Each run skipped the external read fixture. [Suspension history](retention.md#workspace-suspensions) retains the latest decision.

24 December 2026 · Codex · SEC-010. [Request expiry](retention.md#request-content) at b78b2a6 passed 72 API, retention, privilege and migration tests. Deploy compatible readers before clearing any payload.

24 December 2026 · Codex · SEC-010. [Retired key cleanup](retention.md#retired-agent-keys) at 3761fa1 passed 42 migration and platform tests plus two privilege tests on disposable PostgreSQL. Rehearse the backfill before hosted rollout.

23 December 2026 · Codex · SEC-010. [Account suppression review](retention.md#account-suppression-review) at 932e543 passed account isolation, age boundary, repeat and write refusal checks.

23 December 2026 · Codex · SEC-010. [Signed report replay](retention.md#signed-report-replay-rehearsal) at 22d7f98 passed with a disposable database and simulated delivery.

23 December 2026 · Codex · SEC-010. [Local backup inventory](retention.md#local-archive-expiry) at 3f8eafc passed a fresh isolated capture, inventory, restore and retention preview.

23 December 2026 · Codex · SEC-010. [Final report expiry](retention.md#final-qualification-reports) at 5e62ebf passed nine qualification tests including a forced transaction rollback.

23 December 2026 · Codex · SEC-010. [Approval history cleanup](retention.md#approval-history) at c640b02 passed eight qualification tests on disposable PostgreSQL.

23 December 2026 · Codex · SEC-010. [Consent maintenance](retention.md#expired-consent-proofs) at da14427 passed seven qualification tests on disposable PostgreSQL.

23 December 2026 · Codex · SEC-010. [Webhook cleanup](retention.md#delivered-webhook-maintenance) at 4aea7a9 passed eight delivery and qualification tests against disposable PostgreSQL schemas.

23 December 2026 · Codex · SEC-010. [Approval setup cleanup](retention.md#approval-setup) at 3144c44 passed six qualification retention tests.

23 December 2026 · Codex · SEC-010. [Research grant rehearsal](retention.md#research-grant-rehearsal) at 1f37697 preserved the second workspace through cleanup.

23 December 2026 · Codex · SEC-010. [Maintenance checks](retention.md#operator-command) at 80f6a00 prevented a write after a fixture ledger checksum changed.

23 December 2026 · Codex · SEC-010. [Participant GitHub cleanup](retention.md#participant-github-records) at 15c6507 passed local rollback and expiry checks.

23 December 2026 · Codex · SEC-010. [Archive cleanup](retention.md#archived-workspace-settings) at f7c9314 preserved owner history and the second workspace.

23 December 2026 · Codex · SEC-010. [Binding cleanup](retention.md#github-binding-cleanup) at a819197 passed local archive and expiry checks. No live installation changed.

23 December 2026 · Codex · SEC-010. [Disabled profile cleanup](retention.md#disabled-agent-profiles) passed PostgreSQL tests at db0a716. No hosted cleanup ran.

23 December 2026 · Codex · SEC-010. [Superseded check cleanup](retention.md#superseded-check-results) at 64a0085 passed PostgreSQL fixture tests. Current evidence remains protected.

23 December 2026 · Codex · SEC-010. [Closed review retention](retention.md#manual-reviews) passed at 56d0b1e. Ledger 0038 passed rollback, application and replay on empty staging.

23 December 2026 · Codex · SEC-010. [Grant and event maintenance](retention.md#grants-and-events) at a149153 checks outstanding references. The [retention CLI rehearsal](retention.md#operator-command) passed at 155361a. Hold clearance remains manual.

23 December 2026 · Codex · SEC-010. [Research job cleanup](retention.md#terminal-research-jobs) at 43e1c5e passed on disposable data. No hosted deletion ran.

23 December 2026 · Codex · SEC-010. [Terminal action cleanup](retention.md#terminal-github-actions) at 6263f84 preserves unresolved actions and outstanding usage evidence.

23 December 2026 · Codex · SEC-010. [GitHub receipt cleanup](retention.md#github-receipts) at 30b8d15 targets verified outcomes only. Hosted scheduling remains open.

22 December 2026 · Codex · SEC-010. [Local backup expiry](retention.md#local-archive-expiry) passed with a disposable pair at 7cc3de8. Hosted lifecycle and scheduling remain open.

22 December 2026 · Codex · AUTH-011. [Operator suspension](account-recovery.md#confirmed-provider-suspension) passed 17 recovery, migration and privilege checks at 05967f3. Ledger 0037 rolled back in rehearsal, then passed local health checks and staging database replay. The provider confirmation was simulated.

22 December 2026 · Codex · UX-019 and QA-018. [Published help](https://onleash-pearl.vercel.app/help) returned HTTP 200 after 5728e7b. All 11 browser journeys passed, including mobile recovery navigation. [Support guidance](support.md) links both enabled GitHub channels. No report was submitted. SEC-010 [dispatch maintenance](retention.md#dispatch-history) passed on disposable PostgreSQL at 7c75771. [Standalone decision expiry](retention.md#standalone-decisions) passed on the same database service at 849480c.

22 December 2026 · Codex · GH-010, AGENT-003 and INT-003 passed the [live read and stdio trial](local-operations.md#isolated-github-and-mcp-read-trial) at ff624d1. One selected private repository, no provider writes. Independent installation revocation remains open.

22 December 2026 · Codex · AUTH-010. At 89eff2a, 105 tests across six suites passed including [account closure](account-recovery.md#closure-and-replay-checks), pending proof denial and expiry. At bc7fada, [issuance tests](account-recovery.md#revocation-during-issuance) passed four revocation races and a concurrent pairing replay on disposable PostgreSQL. Hosted enforcement remains open.

24 December 2026 · Codex · SEC-010 at 638c25a passed populated upgrades from 0011 and 0015 to 0042 and an isolated 0041 request upgrade. The older writer cannot use the new conflict target. Verify a matching restore before any cutover.

24 December 2026 · Codex · SEC-017 at ad8e8f6 preserved malformed archive pairs and passed a scratch restore. Six legacy pairs still need capture evidence under SEC-010.

24 December 2026 · Codex · BASE-013 at b6c65f4 rejected 16 unsafe staging role configurations on disposable PostgreSQL 17. Verify hosted bindings separately under BASE-009.

22 December 2026 · Codex · SEC-010 and BASE-009 remain open. [Qualification steps](retention.md#qualification-setup-steps) passed at 8873e8c. The [isolated rollback](environment-boundaries.md#production-rollback-rehearsal) verified the historical database only.

22 December 2026 · Codex · AGENT-005, AGENT-006 and DATA-006. At 586381e, 35 tests passed across platform, runtime and agent suites. The [rotation and historical evidence trial](agent-platform.md#external-key-continuity) used disposable keys, loopback HTTP and synthetic incident windows. Production key custody and recovery remain open.

22 December 2026 · Codex · INT-004 and INT-005. The [local webhook trial](organization-quickstart.md#local-webhook-trial) at 49f4582 passed three receiver and recovery scenarios. The test used loopback HTTP with disposable consent and signing keys. A second developer integration and live delivery remain separate checks.

22 December 2026 · UX-002 · Codex · All ten Chromium journeys passed at 44e7ed8. A repeat of the seven-route layout test at f3a9de3 verified a single skip target. See the [component review](entry-routes.md#workspace-component-review) for scope.

22 December 2026 · UX-015 · Codex · 5129bdd. Ten [Chromium journeys](../tests/e2e/owner.spec.ts) passed locally. Both workspace themes met the 4.5:1 threshold on all ten decision labels at desktop and narrow touch sizes. Demo checks covered system preference changes and the compact selector. Screen reader and physical device checks remain open.

22 December 2026 · INT-008 · Codex · 8117245. Four A2A tests passed with SDK 1.3.0. Independent loopback [HTTP](../packages/a2a/test/http.test.ts) and [JSON-RPC](../packages/a2a/test/card.test.ts) servers exchanged harmless messages. Discovery granted no authority. The HTTP server observed disconnects on caller cancellation and deadline expiry. This covers client transport cancellation only. Remote task termination and third-party production interoperability were outside the trial.

Keep a dated entry for each rollout, including aborted attempts. Pin candidate and fallback revisions and compare both ordered migration ledgers before starting. Record the person running the rollout and the decision to continue or stop. For hosted attempts, attach the completed candidate checklist, image digests, traffic cohort, observation interval, monitoring links and actual rollback outcome if used.

### 21 December 2026 · Local owner preview

| Field | Record |
| --- | --- |
| Candidate | `8e8a53014ac27a841cf171aad67a08920d936dd7` |
| Rollout owner and scope | Codex ran the local rehearsal on loopback with disposable PostgreSQL. No hosted traffic. |
| Schema | Both revisions require the exact ledger 0001–0030. The migrations directory has the same Git tree `ae6b8db49d5244f6934168b07e642aebd82dcde0` and the database loader is unchanged. |
| Canary | Two Chromium sessions in the [workspace journey](../tests/e2e/owner.spec.ts) exercised invitation acceptance, role changes, removal and switching during a delayed refresh. Stop on unexpected throttling, stale identity or access after removal. |
| Result | The initial rehearsal exposed a shared request limit. With roster reads isolated, all seven journeys passed without skips. The [API regression](../apps/api/test/platform-workflows.test.ts) also verified navigation after throttling. |
| Fallback | Rebuild API, web and worker together at `27b580a07fed545e081c09b1094dba4a341f6a4c`. Keep schema 0030. Verify readiness and workspace access before reopening traffic. The earlier build shares the roster limit. No rollback executed. |
| Decision | Local checks passed. Hosted release remains on hold pending the production gates below. |

## Local progress on 22 December 2026

Owner navigation · All nine local Chromium journeys passed with [dedicated workspace navigation](../tests/e2e/owner.spec.ts). Developer tools expose service configuration, pairing and integration examples.

[Wallet connector review](change-review.md#wallet-connector-review-on-22-december-2026) · The frozen web build passed injected-wallet decline and retry. Seven deprecated transitive dependencies remain in the connector graph.

[Comment revisions](connected-workflows.md#revise-a-proposed-github-comment) · A PostgreSQL fixture verified the rejected draft stayed intact, replaying its digest failed and two competing approvals produced one revised comment at the simulated provider. Live GitHub publication remains pending.

[Account lifecycle](account-recovery.md#export-and-delete-an-account) · Migration 0033 and [account tests](../apps/api/test/accounts.test.ts) cover deletion authorization, concurrent requests, last-owner checks and loss of credential access. Full erasure and backup expiry remain open.

## Local progress on 21 December 2026

Owner entry and demo · [GitHub CI](https://github.com/Samarth208P/onleash/actions/runs/50862180658) passed the real sign-in entry and isolated demo journey. Sample changes, restart and revocation left an authenticated test approval pending.

Research and evidence · [Pinned source fixtures](../apps/api/test/research-fixture-v1.ts) cover matching and mismatched runtime output. For each success in the selected period, the dashboard separately counts a matching authorization record and a repository readback or GitHub receipt. A missing record is unknown. Late evidence can change these counts while the receipt total for its original arrival period stays separate.

Consent and input modes · Nine Chromium journeys passed at 2f9249b without skips. [Required coverage](../tests/journey-reporter.ts) checks keyboard and touch variants of agent setup and approval decisions separately. Narrow Chromium viewports cover 360 and 390 CSS pixels. Physical devices and screen-reader results remain open. The [previous preview run](https://github.com/Samarth208P/onleash/actions/runs/50860754590) passed before these changes.

28 December 2026 · Codex · OPS-001, WORK-007, WORK-008 and QA-011 at 567d219. The [hosting comparison](capacity.md#free-hosting-review) rules out continuous free operation. All 59 focused tests passed on local PostgreSQL 17 with mock providers. The [shutdown test](../apps/api/test/actions.test.ts) held the publication response while stopping the worker, verified the live lease and then observed one verified action with the lease cleared and no further claim. The same suite covered transient provider failures, lost responses, process termination and expiry starvation. Staging still needs an actual hosted restart and drain check.

Worker recovery · [Local restart and process termination](worker-operations.md#crash-rehearsal-on-22-december-2026) preserved one charge and prevented repeat publication. Hosted supervision remains open.

Incident intake · GitHub returned enabled for [private reporting](../SECURITY.md) on 22 December 2026. SEC-012 and OPS-017 passed the [owner escalation tabletop](incident-response.md#private-escalation-drill) at 8dbf5ae. Timed alert delivery remains open.

Accessible controls · [Five Chromium journeys](../tests/e2e/owner.spec.ts) checked names on consent, decision and event creation controls, dialog focus and keyboard return.

Decision accessibility · [Desktop and narrow touch journeys](../tests/e2e/owner.spec.ts) verified ten approval labels, contrast and reduced motion. All nine Chromium journeys passed locally. The screen-reader trial is still open.

Environment separation · [Boundary review](environment-boundaries.md#boundary-review-on-22-december-2026) initially found no verified staging environment. The [staging database](environment-boundaries.md#staging-database-rehearsal) now has ledger 0038. [Separate logins](environment-boundaries.md#restricted-staging-logins) passed empty queue and synthetic proposal checks. Full service deployment remains open.

Workspace onboarding · [Aggregate counts](retention.md#first-day-workspace-onboarding) use existing timestamps, exclude incomplete and expired observation windows, and store no new analytics records.

Execution charge retention · [Migration 0035](retention.md#execution-charges) rolled back in rehearsal, then applied and replayed on staging. Neither runtime login has charge deletion rights.

Installation budget retention · [Migration 0034 and fixtures](retention.md#github-installation-budgets) cover expired counters, concurrent reservations and delayed provider cooldowns. Refresh runtime grants before rollout.

Participant proof retention · [Migration 0032 and local role fixtures](retention.md#expired-participant-proofs-and-rate-windows) cover bounded expired proof removal, preserved request history and concurrent rate-window updates.

Delivered webhook retention · [Migration 0031 and local fixtures](retention.md#delivered-webhook-maintenance) cover scoped 14-day cleanup of successful delivery payloads, preserve immutable replay markers and skip unresolved deliveries. No live cleanup was activated.

Research retention · [Migration 0030](../apps/api/migrations/0030_research_evidence.sql) and [maintenance tests](../apps/api/test/platform-workflows.test.ts) cover 14-day content removal, 30-day evidence expiry, separate tenant and hold checks, and preserved metrics during the audit window. Other classes and backup verification remain open. The [future plan proposal](capacity.md#proposed-migration-from-owner-preview) preserves preview assignments without enabling billing.

Workspace suspension · Migration 0029 and local runtime grants passed the upgrade and privilege tests. The [operator drill](worker-operations.md) covers a workspace hold, independent dispatch controls and reviewed recovery. Owners retained access to permitted exports and revocation under capacity restrictions. Hosted migration and operator access checks remain open.

Approval priority and privacy · A 102-request fixture verified earliest-expiry paging after cancellation. Synthetic historical labels are excluded from comparison metadata while aggregate outcomes remain counted. [Privacy checks](../apps/api/test/redaction.test.ts) cover local logs, errors, analytics and exports. Verify downstream log collection separately.

Owner notifications · All seven Chromium journeys passed locally, including notification resolution in two sessions and an execution review with zero dispatch attempts. [Review tests](../apps/api/test/action-reviews.test.ts) verified owner isolation, rejection of workspace credentials and a separate polling allowance. The [timing and quota run](https://github.com/Samarth208P/onleash/actions/runs/50853650962) also passed upstream.

Quota and metrics checks · [Quota CI](https://github.com/Samarth208P/onleash/actions/runs/50852499429) passed on the upstream branch. [Agent timing](../apps/api/src/services/agents/README.md) now reports approval wait, execution percentiles, sample counts and failure groups. Synthetic data verifies different approval and completion periods.

## Local progress on 19 December 2026

Workspace controls · PostgreSQL fixtures verified both action decision paths and migration replay from four populated baselines. [Team retention](retention.md#workspace-maintenance-rehearsal) demonstrated rollback and isolation on disposable data. No live cleanup was enabled.

Owner preview retention and integrations · [Retention targets](retention.md) recorded. 595 Vitest tests passed with disposable PostgreSQL. The [packed SDK](sdk-release.md) passed an isolated consumer rehearsal. Published terms, hosted expiry and independent integration remain open.

Local capacity, export and entry routes · 585 Vitest tests and seven Chromium journeys passed. [Capacity thresholds](capacity.md) used synthetic inputs. The [export journey](../tests/e2e/owner.spec.ts) reconciled 20,007 decision IDs in two files. Hosted metering, recovery and operator controls remain open.

The [approval race](../tests/e2e/owner.spec.ts) at `9a36319` passed in isolated Chromium sessions. The build, 566 Vitest cases and all seven browser tests passed. The [release guard](../scripts/check-release.mjs) at `a5cdcbd` passed all three local checks. These checks do not establish live provider behavior.

At `5888e73` the production build, type checks, lint, compiled smoke, 565 Vitest cases and six Chromium journeys passed locally. The [usage migration](../apps/api/migrations/0028_execution_usage.sql) requires updated grants and a staging backfill rehearsal. Launch settings still require capacity measurements.

At `81f07be`, an isolated checkout passed 560 Vitest tests in 72 files, the production build and six Chromium journeys. The [metrics fixture](../apps/api/test/metrics-reconciliation.test.ts) reconciled 120 jobs and checked tenant separation. Browser and agent tests used simulated providers.

The recovery and route review batch through `99f7aae` passed 551 Vitest cases in 69 files, six Chromium journeys, production build and compiled API smoke locally. [Recovery verification](account-recovery.md) used a virtual passkey and simulated provider. Apply migration 0027 and updated grants before startup. [Route probes](route-permissions.md) exercise the outer access checks. Hosted access controls and [downstream redaction](redaction.md) remain unverified.

At `8a92827`, 543 Vitest cases passed in 65 files with disposable PostgreSQL 17. The compiled API smoke check, type checks, lint and clean LF formatting passed. [GitHub CI](https://github.com/Samarth208P/onleash/actions/runs/50498490675) at `f55ff4f` passed the build and six Chromium cases including managed and external setup. [Worker evidence](worker-operations.md) covers a missing wake and queue age with healthy readiness. The [trust review](architecture/threat-model.md) records open verification work. The [environment inventory](environment-boundaries.md) used synthetic data. No hosted isolation or live provider claim follows from these checks.

The working tree based on 2557b9a passed 517 tests in 59 files on PostgreSQL 17 and the web production build. [Setup tests](../apps/api/test/github-setup.test.ts) cover single-use callbacks and revoked access. [Worker tests](../apps/api/test/actions.test.ts) cover 60 expired proposals ahead of a fresh approval. Provider responses were simulated. The [two-workspace test](../apps/api/test/github-installations.test.ts) exercises installation verification, repository consent, isolated revocation and reads with mocked GitHub responses. The [passkey lifecycle](../tests/e2e/passkeys.spec.ts) passed in Chromium with a virtual authenticator. Live installation control, physical devices, external writes and hosted recovery remain unverified. The [change review process](change-review.md) defines review cadence and rollback responsibilities.

The next local run based on 13d9f74 passed 533 tests in 63 files against PostgreSQL 17. The production build and all four required Chromium journeys passed. [Operator stops](worker-operations.md), [review history](../apps/api/test/action-reviews.test.ts), [pairing](../apps/api/test/mcp-pairing.test.ts) and signed webhook recovery have local evidence. Hosted CI and independent receiver validation remain open.

## Build and correctness

- [ ] BASE-002–BASE-007, QA-015 — Frozen installation on pinned Node and pnpm, clean LF checks, lint, type checks, builds, documentation links and advisory scans pass.
- [ ] BASE-005, QA-012 — PostgreSQL 17 migration and grant tests, compiled smoke, browser suite and contract checks pass. Record totals and investigate every unexpected skip.
- [ ] ORG-018, ORG-020, QA-009 — Two installations, two organizations, a shared member and unrelated actors show zero cross-tenant disclosures in API, browser, worker, exports and receipts.
- [ ] AUTH-003, AUTH-013, AGENT-006 — Account linking, recovery, logout, retired-key verification and membership removal preserve ownership and invalidate obsolete access.
Local evidence for GH-001 and GH-004 on 19 December 2026 covers [migration 0017](../apps/api/migrations/0017_github_bindings.sql), conflicting inserts, mocked API and MCP dispatch, and cancellation after reinstall. Live installation control and independent revocation remain open.

- [ ] GH-015, AGENT-017, QA-005 — Two installations work independently. Only the agent owner can approve. Race decisions, malformed or changed proposals and expiry produce zero unauthorized approvals.
- [ ] GH-013, WORK-017, QA-011 — Authorized fixture and simulated outage tests show zero duplicate writes. Check 60 expired proposals, crash, lost response, ambiguous match and manual resolution. Record trial counts.
- [ ] WORK-018, QA-007, INT-007 — Pause, revocation and provider removal deny every newly attempted protected operation. Independent receiver validates historical evidence.
- [ ] SAAS-011, QA-010 — Signup requires no operator provisioning. Concurrent requests respect workspace and connection limits. Capacity restrictions preserve revocation.

## Customer readiness

- [ ] UX-013, QA-013, QA-014 — Critical paths pass keyboard, contrast, reduced motion, screen-reader, mobile and WCAG 2.2 AA review.
- [ ] UX-018 — At least four of five owners connect in under three minutes and finish the approved workflow in under five unaided. Confirm receipt lookup and revocation.
- [ ] SEC-010, SEC-011, AUTH-010 — Publish reviewed privacy, acceptable-use and service terms. Demonstrate export, deletion, retention expiry and appropriate evidence preservation.
- [ ] SEC-003, SEC-006, SEC-008, SEC-016 — Verify effective hosted grants, ingress and log redaction. Record [independent review scope](independent-security-review.md), remediation and remaining restrictions.
- [ ] INT-004, INT-006, QA-018 — Independent integration, signed delivery and duplicate handling work from the published instructions. Support and private incident reporting contacts are reachable.

## Operations

- [ ] OPS-005, OPS-016 — Rehearse exact production-like origins, authentication callbacks, application installation and schema-compatible deployment in isolated staging.
- [ ] OPS-010 — Stop worker progress with healthy HTTP. Detect and deliver an actionable alert within 60 seconds. Verify escalation and recovery.
- [ ] OPS-013, OPS-014 — Restore encrypted database and separately protected signing material in isolation. Compare observed recovery and loss against agreed targets and verify old and new evidence.
- [ ] OPS-015 — Stop dispatch, reconcile leases, deploy a compatible rollback build and verify no replay or lost grant history.
- [ ] OPS-018, OPS-020, QA-016 — Record seven consecutive days, realistic peak traffic, approval latency and monthly projection with headroom. Confirm service terms and no unapproved spending.
- [ ] QA-019 — Run `node scripts/task-queue.mjs --candidate` on the proposed revision and keep the full result. The command exits with status 1 while any P0 task except QA-019 and QA-020 remains open, including tasks outside the rehearsal chain. A clean result permits manual review only. Confirm evidence for all preceding gates and no unresolved launch blocker. Record approval and named rollback owner.

## Canary and release

- [ ] QA-020 — After approval, deploy the candidate with new public traffic held back. Confirm readiness, restricted database role, one successful scoped workflow and revocation on a canary account.
- [ ] QA-020 — Open free self-service signup with limits enabled. Verify independent signup, workspace creation, team invitation, pairing, receipt and denial after revocation. Observe queues, errors and consumption before marking the release complete.

### Stop and roll back

If isolation fails, a fresh operation succeeds after revocation, a write duplicates or safe operation cannot be confirmed, suspend new dispatch and public registration. Preserve owner revocation and incident evidence. Notify on-call. Reconcile unsettled attempts against provider records. Restore the compatible application build without deleting grants, journals or history. Resume only after verifying controls and recording the incident decision.

### Local verification order

Use an isolated checkout and a disposable, loopback PostgreSQL 17 database. Set `TEST_DATABASE_URL` for tests, smoke and all three browsers. Install the pinned Foundry toolchain and ensure OpenSSL is available for the [WebKit HTTPS fixture](../apps/web/README.md). Do not use a customer database or real provider credentials.

```sh
pnpm install --frozen-lockfile
pnpm audit --prod
pnpm audit
pnpm check
pnpm --filter @leash/contracts build
pnpm test
pnpm build
pnpm test:smoke
pnpm test:capacity
pnpm exec playwright install chromium firefox webkit
ONLEASH_REQUIRE_JOURNEYS=1 ONLEASH_BROWSER=chromium pnpm test:e2e
ONLEASH_REQUIRE_JOURNEYS=1 ONLEASH_BROWSER=firefox pnpm test:e2e
ONLEASH_REQUIRE_JOURNEYS=1 ONLEASH_BROWSER=webkit pnpm test:e2e
pnpm --filter @leash/contracts test
```

Follow the [owner preview](owner-preview.md) for Docker verification and [local operations](local-operations.md) for the separate restore drill. Record any generated declaration changes before claiming a clean build.
