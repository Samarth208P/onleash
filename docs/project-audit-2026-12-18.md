# Onleash release audit and fix list

18 December 2026 · Local working tree at `b6c0612ee870aa3d5e23c2c4e9f8bee7f00e599f` plus eight modified files. Line numbers refer to this snapshot.

**FAIL for a public release · HIGH overall risk.** Keep the owner preview local while the high advisories are resolved or formally dispositioned and owners can reach all pending decisions. No confirmed critical issue or live credential was identified in the reviewed material. This is a read-only engineering review, not a security certification. No deployed environment was tested.

## Remediation log

The rating above is the original baseline. The findings below retain their original line numbers. The changes address the code risks separately from hosted release qualification. [PR 52](https://github.com/Samarth208P/onleash/pull/52) covers the connector upgrade, grant checks, history index and provider tests. [PR 53](https://github.com/Samarth208P/onleash/pull/53) shares interval validation across the web and API, tests injected wallet sign-in after a declined signature and verifies the seven-row tail of a 20,007-decision export.

| Audit IDs | Change and verification |
|---|---|
| H01–H03, M19–M23, L19–L21, L23, L25 | [PR 50](https://github.com/Samarth208P/onleash/pull/50) updated validation, connector dependencies, CI and pinned image manifests. Both pnpm audits returned zero advisories again after the follow-up WalletConnect upgrade. Keep supply-chain reviews separate from browser and wallet compatibility testing. |
| M08–M13, M24, L16–L18, L26 | PR 50 limits GitHub response bytes, checks recovery pages, validates action IDs and receipts, enforces framing policy and aligns upload exclusions. Follow-up tests cover SDK and API fixtures, ambiguous matches, failed response streams and oversize bodies. |
| H04, M04–M07, M14–M18, L08, L10–L15, L24, L27 | [PR 51](https://github.com/Samarth208P/onleash/pull/51) adds owner paging, bounded polling, retries, measured sample counts, expiry handling and browser CI. Tests include a changed approval between pages and isolated sessions. Queue failures include safe aggregate diagnostics. |
| M01–M03, L01–L07, L09 | PR 51 uses an export-specific budget and 500-row redacted pages. Browser memory is bounded by a 20,000-row file limit. Larger ranges offer numbered files with separately verified counts and boundaries, even when many decisions share a timestamp. A throttled data page retries once after 61 seconds. Cancellation interrupts that wait or takes effect after an in-flight page. A local Chromium run downloaded 20,000 plus seven distinct rows. JavaScript heap samples for the larger file rose from 8.8 MB after garbage collection to a sampled high of 15.0 MB (19 samples). This excludes native memory and can miss spikes. Exports verify counts, range and uniqueness across requests without a transactional snapshot. The browser test downloads JSON and CSV after cancellation and an interrupted second page. |
| L22, Q02 | Removed unused CORS, Drizzle, Octokit and operator validation dependencies. Upgraded WalletConnect to 2.26.2. Seven deprecation notices remain in the Wagmi 2 connector chain, down from 16. These are the MetaMask SDK family, its QR dependency, Safe gateway SDK and axios-retry. RainbowKit 2.2.11 declares Wagmi 2 as a peer. Replacing the connector stack requires testing injected wallets, mobile pairing and signatures together. Do not replace connector APIs through an incompatible major override. |
| Q01 | In a disposable PostgreSQL 17 fixture with 50,000 decisions and four connections, the one-hour query used a sequential scan at 8.276 ms and an indexed plan at 0.242 ms. The seven-day query retained a sequential scan. These are individual local runs. Migration 0011 adds the connection/time/ID index. Measure creation time and write blocking before a hosted rollout. |
| Q03–Q05 | Recovery, client address selection and local and hosted grant statements have local fixtures. Live GitHub publication, effective hosted proxy routing, actual deployed roles and hosted policy checks remain unverified. No live provider write or hosted migration was performed. |
| Q06 | A2A discovery and message fetches now support cancellation, a 15-second timeout, same-origin checks, redirect refusal and a 1 MiB response budget. Tested against a loopback agent. |

For the updated checks run `pnpm install --frozen-lockfile`, `pnpm audit`, `pnpm audit --prod`, `pnpm check`, `pnpm test`, `pnpm build` and `pnpm test:e2e`. Use disposable local PostgreSQL with the permissions needed for the schema and transaction-scoped test role. The browser suite uses Chromium and ports 3290 and 3292. Deploying the API requires matching database migrations and runtime grants. Review the [operations guide](local-operations.md) first.

## Scope and evidence

- Inventoried 415 tracked files, 397 text candidates, 13 package manifests, one pnpm lockfile, one CI workflow, Docker and hosting configurations, 41 tracked Markdown files and the untracked planning directory. Reviewed selected source paths in depth. No tracked SKILL.md, AGENTS.md or repository hook directory surfaced. The audit instructions came from the conversation.
- Reviewed the current changes to apps/api/src/services/agents/{index.ts,README.md}, apps/api/test/platform-workflows.test.ts, apps/web/src/app/platform/actions.ts, apps/web/src/features/agents/{dashboard.tsx,owner.ts}, apps/web/test/owner.test.ts and docs/owner-preview.md. The untracked output/pdf draft plans are context only. Archives, PDFs and ignored local credentials were excluded.
- Web and portal requests cross server actions, cookies and the Fastify API. Reviewed owner/session and proposal checks in apps/api/src/{app,accounts,passkeys,platform,platform-workflows}.ts, services/{agents,actions}, and portal schema handling. PostgreSQL holds sessions, grants, decisions, queued jobs and receipts. Reviewed migrations 0003–0010 selectively, local role bootstrap and Supabase hardening.
- Workers in apps/api/src/{worker-main,background,platform-worker,outbox}.ts handle queued work, webhook delivery and maintenance. Other boundaries include GitHub token issuance and publication, runtime RPC, wallet CLI scripts, external A2A cards, SDK/MCP clients, api/, netlify/functions/ and contracts/src/ResearchReceipt.sol. Contract and chain coverage was limited to source orientation and configuration.
- Secret-pattern matches were consistent with examples, tests, local connections or public evidence. Reviewed paths for dynamic SQL, subprocess invocation, browser sinks, external requests and instruction-like text. The two unusually long encoded text matches were hex data in packages/identity/bootstrap-proposal.json:86 and packages/identity/test/research-receipt-reviewed.json:4. No hidden directive identified. Git history, external installers, binary provenance and private files remain outside this scan.
- Existing controls worth preserving include owner-scoped activity cursors, a strict export field list, locked decisions with digest and expiry checks, guarded retries, schema-name validation in apps/sample-portal/src/server/store.ts:43–46, and pinned CI action revisions. apps/api/test/actions.test.ts:134–181 already simulates concurrent approvals and lost-response recovery. A live provider rehearsal is separate.

## Confirmed findings

IDs identify work items. Each row describes the observed condition, possible consequence and smallest useful change. A confirmed dependency match establishes version exposure only. It does not establish that affected functions execute in this deployment.

### CRITICAL

None confirmed.

### HIGH

| ID | Evidence | Impact and fix |
|---|---|---|
| H01 | apps/api/package.json:29, apps/web/package.json:27, packages/shared/package.json:18, packages/sdk/package.json:12, pnpm-lock.yaml:4951–4957 | Zod 3.22.4 and 3.25.76 match [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) for memory exhaustion. Direct pins span multiple workspaces. The API body limit at apps/api/src/app.ts:128 narrows some inputs. Inventory collection validators and migrate direct and transitive consumers to compatible patched releases. Registry threshold 4.6.6. Run schema and error-contract tests before merging a major upgrade. |
| H02 | pnpm-lock.yaml:4875,4887,4899,4911, apps/api/package.json:30, apps/web/package.json:18 | ws 7.5.13 and 8.18.0, 8.21.0, 8.21.3 match two major-line entries for [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr). 8.18.0 also matches [GHSA-96hv-2xvq-fx4p](https://github.com/advisories/GHSA-96hv-2xvq-fx4p). Resource exhaustion risk in affected WebSocket clients or servers. Update viem/isows and wallet dependency chains to resolve 7.5.14+ and 8.23.0+ within their respective majors. Verify all four lock entries and smoke-test wallet connections. |
| H03 | pnpm-lock.yaml:2959, apps/web/package.json:18 | WalletConnect/Reown chain resolves decode-uri-component 0.2.2. [GHSA-qr28-fpjm-wq7f](https://github.com/advisories/GHSA-qr28-fpjm-wq7f) concerns excessive decoding work. Update the owning connector chain to a compatible resolution at least 0.5.1. Test wallet links and malformed input handling. |
| H04 | apps/api/src/services/actions/index.ts:222–229, apps/web/src/features/agents/dashboard.tsx:33–35,85–86,115–125 | The owner inbox returns the newest 100 pending-first rows with no continuation. More than 100 pending proposals across connections can hide older requests until they expire. All outcomes can also omit history. Add a stable cursor with an ID tie-breaker, independent pending totals and separate history paging. Test 101 pending requests plus completed ones and decisions between pages. |

### MEDIUM

| ID | Evidence | Impact and fix |
|---|---|---|
| M01 | apps/api/src/platform.ts:94–100, apps/api/src/services/agents/index.ts:105,120–121, apps/web/src/features/agents/owner.ts:143–156 | Each 50-row export page consumes the shared owner budget of 60 calls per minute. 3,001 rows require 61 calls before profile, inbox or approval traffic. A fast run in one window can fail and consume capacity for other actions. Add a separately bounded export endpoint or paced continuation with retry metadata. Test overlapping approvals and an export larger than 3,000 rows. |
| M02 | apps/web/src/features/agents/owner.ts:88–116,138–157, apps/web/src/features/agents/dashboard.tsx:199–209 | Every ID and serialized page stays in memory until Blob creation. Large ranges can stall or exhaust a browser. Stream bounded output or generate a private short-lived file server-side. Measure peak memory and cancellation on a large fixture. |
| M03 | apps/api/src/services/agents/index.ts:117–121, apps/web/src/features/agents/owner.ts:98–104 | Period exports send resource, connection ID and reason to the browser on every page before discarding them. The saved file is redacted. Minimize export responses to the four allowed fields and cursor at the API boundary. Assert the response keys as well as file contents. |
| M04 | apps/api/src/platform.ts:133,206,270,450, apps/api/src/platform-workflows.ts:254,260, apps/api/src/accounts.ts:182 | Lists silently stop at 100 or 200 sessions, jobs, connections, agents, events or decisions. Older resources can disappear from management views. Return explicit continuation and stable ordering. Prioritize active grants and sessions, and show whether the visible count is partial. |
| M05 | apps/api/src/platform.ts:70–75,138, apps/api/src/services/agents/index.ts:146–147, apps/web/src/features/agents/dashboard.tsx:357,418,626 | Capped connections count as active in the list but are excluded from metrics. Show separate lifecycle and remaining-capacity states or share one definition. Test a connection whose used and maximum call counts are equal. |
| M06 | apps/api/src/services/actions/index.ts:125–144, apps/web/src/features/agents/owner.ts:3–8, apps/api/src/platform.ts:482–486 | Pairing and credential issuance do not check remaining calls. Owners can receive a credential that cannot start new work. Distinguish status-only access from new work, guard setup when capacity is exhausted and retain status retrieval for prior actions. This is not evidence of quota bypass. |
| M07 | apps/web/src/features/agents/dashboard.tsx:48–84, apps/api/src/services/actions/index.ts:228,293–299 | Polling updates only approved and running rows from the latest 100. Unknown actions can later reconcile, yet the screen stops following them. A displaced item keeps its stale state. Poll tracked IDs through a bounded owner endpoint, include unknown until resolved and display a stale indicator after the limit. |
| M08 | apps/api/src/services/actions/github.ts:132–148, apps/api/src/services/actions/README.md:7 | Recovery examines only the first 100 comments. A matching later comment can be missed and uniqueness cannot be confirmed on a truncated listing. Follow pagination under a time/page budget. Keep manual review for incomplete searches and never repost during recovery. Test a match on page two and two matches across pages. |
| M09 | apps/api/src/services/actions/github.ts:81–97,133–136 | A timeout bounds elapsed time but JSON responses are buffered without a byte ceiling, including entire comment lists. Cap bytes while reading, cancel over-limit bodies and keep uncertain writes in reconciliation. Add a large-response fixture. |
| M10 | apps/api/src/services/actions/github.ts:83–97, apps/api/src/services/actions/index.ts:349–381 | Fetch errors become transient but response body read errors occur outside that handler. A transport interruption after headers can fail an otherwise retryable read. Classify body transport errors separately from invalid JSON. Test pre-dispatch interruption and post-dispatch uncertainty independently. |
| M11 | packages/sdk/src/index.ts:145–148,164–167, packages/sdk/test/sdk.test.ts:17–28,47 | Status checks the returned connection but never compares the returned action ID to the requested one. A wrong response on the same connection can be attributed to the wrong action. Require both IDs and add a same-connection wrong-ID test. |
| M12 | packages/sdk/src/index.ts:30–55, docs/actions.openapi.yaml:201–233 | Outcome parsing allows verified with no receipt, arbitrary 64-character digests and fractional receipt IDs. Tighten these invariants in SDK and contract, validate provider links against the intended origin and add malformed-response fixtures. |
| M13 | apps/web/next.config.ts:19–39, apps/sample-portal/next.config.ts:6–15 | Reviewed app header rules omit frame restrictions on sensitive pages. Hosting policy remains unverified. Declare a frame-ancestors policy for approval, consent and settings pages after checking supported embedding, then assert effective headers in each hosting environment. |
| M14 | playwright.config.ts:3–5, package.json:30, tests/e2e/.gitkeep, apps/web/test/platform-browser.mjs:15–21, .github/workflows/ci.yml:43–55 | The configured end-to-end directory contains only a placeholder. A separate browser script exists outside discovery and the CI job does not run the end-to-end command. Wire a disposable browser fixture into CI and require a nonzero test count. |
| M15 | apps/api/migrations/0006_agents.sql:4–11, apps/api/src/services/agents/index.ts:128–143 | The migration adds nullable job timestamps and updates them on future transitions only. Pre-existing terminal jobs without finished_at drop out of windowed totals. Backfill only from trustworthy history or surface an unknown-time count. Test an upgrade containing terminal jobs. |
| M16 | apps/api/src/services/agents/index.ts:128–137, apps/web/src/features/agents/dashboard.tsx:420–441 | Duration percentiles depend on started_at. Failures before execution can count in outcomes but contribute no duration. The UI gives no timed sample size. Return the measured count, label the percentile population and test missing starts and cancellations. |
| M17 | apps/web/src/features/agents/dashboard.tsx:299–313,364–390,405–409 | Retrying the same failed custom range clears the error without changing the path, so loading can remain indefinitely. Clicking an already selected preset does not refetch either. Add a refresh revision and explicit retry. Test failure followed by the same query. |
| M18 | apps/web/src/features/agents/dashboard.tsx:283–297 | Profile and history use a single Promise.all. Either failure hides both successful and failed data with no independent retry. Separate request states and test each partial failure. |
| M19 | .github/workflows/ci.yml:43–55, package.json:23–24 | No dependency advisory check appears in the tracked CI job or check script. Add production and full-tree reporting, a high-severity gate and documented time-limited exceptions with owners. |
| M20 | pnpm-lock.yaml:2913 | css-what 6.2.2 through RainbowKit/vanilla-extract matches [selector serialization](https://github.com/advisories/GHSA-4x64-245j-54h4), [parser recursion](https://github.com/advisories/GHSA-2xp8-p559-r942) and [serializer recursion](https://github.com/advisories/GHSA-9j36-46c5-8qff) advisories. Upgrade the parent to a compatible 8.1.0+ resolution and verify generated styles. Untrusted selector exposure was not established. |
| M21 | pnpm-lock.yaml:4698,4703 | uuid 8.3.2 and 9.0.1 match [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq) for specific buffer-using methods. Upgrade wallet dependencies to resolve 11.1.1+ and check connector tests. |
| M22 | pnpm-lock.yaml:4887,2959 | Additional moderate advisories for [ws 8.18.0](https://github.com/advisories/GHSA-58qx-3vcg-4xpx) and [decode-uri-component 0.2.2](https://github.com/advisories/GHSA-vcc3-ghjq-m6fr). Resolve with H02–H03 and confirm both IDs disappear. |
| M23 | pnpm-lock.yaml:3187, apps/api/package.json:33 | Dev-only esbuild 0.18.20 matches [GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99). No affected dev-server use was demonstrated. Trace the build-tool parent and remove or update it to resolve at least 0.24.3. |
| M24 | .gitignore:11–21, .dockerignore:1–18, .vercelignore:1–21, scripts/deploy-api.ps1:17 | Upload and build exclusions differ from Git exclusions for .jks, private-keys/, keystores/ and .secrets/. The staging script catches .secrets but misses some other patterns. Align exclusion lists and test them with inert sentinel names. No actual upload was observed. |

### LOW

| ID | Evidence | Impact and fix |
|---|---|---|
| L01 | apps/web/src/features/agents/dashboard.tsx:218–244,259, apps/web/src/app/platform/actions.ts:27–33 | Cancel stops the next page or download after cleanup but leaves the current request running until completion or timeout. Add request cancellation where supported or describe the stop-after-page behavior. Test cancellation during a delayed page. |
| L02 | apps/web/src/features/agents/dashboard.tsx:207,234,327–330 | Generic file names lose period context. Include UTC bounds and export type without exposing user or repository identifiers. |
| L03 | apps/web/src/features/agents/dashboard.tsx:412–415,454 | Filters use UTC while decision rows render in local time without an explicit zone. Near midnight the calendar dates may differ. Label the local zone or render UTC consistently. |
| L04 | apps/web/src/features/agents/dashboard.tsx:364–390,412–415 | Opening Custom changes control state before applying the range. The label derives from the path instead of showing the actual returned start and end. Separate draft inputs from applied filters and display the server bounds, including the exclusive end. |
| L05 | apps/web/src/features/agents/dashboard.tsx:315–324,452–469 | Loaded-row export remains enabled while Load more is pending. The just-requested rows can be absent. Disable these two controls during pagination or explicitly freeze and label the row count at click time. |
| L06 | apps/web/src/features/agents/dashboard.tsx:12–14,227, apps/web/src/app/platform/actions.ts:42–50 | Successful responses are cast to TypeScript types. Validate metrics, rows and cursors at the boundary and reject non-boolean decisions and malformed counts before export. |
| L07 | apps/web/src/features/agents/owner.ts:140–156, apps/api/src/services/agents/README.md:7 | Count reconciliation and ID uniqueness cannot establish exact membership when an equal-count substitution occurs. Narrow the documentation claim, validate timestamps against the period and use an immutable snapshot if exact evidence is required. |
| L08 | apps/api/src/services/agents/index.ts:119–121 | A missing or out-of-scope cursor makes the subquery empty and appears to be the end of history. Return a uniform invalid-cursor response without revealing ownership. Test stale and foreign cursors. |
| L09 | apps/api/src/services/agents/index.ts:11–17,106–114, apps/web/src/app/platform/actions.ts:99 | UTC interval validation is duplicated. The web regex also assumes exactly 24 characters for each timestamp. Share window parsing and test boundary serialization across both routes. |
| L10 | apps/api/src/services/agents/index.ts:34–38, apps/web/src/features/agents/dashboard.tsx:339–350 | Key history loads every retired key with the profile and sorts only by time. Add stable key paging if rotations are frequent. |
| L11 | apps/web/test/owner.test.ts:69–121, apps/api/test/platform-workflows.test.ts:171–203 | Export tests cover two mock pages and three SQL pages separately. No combined browser-to-file assertion. Test both formats, actual saved content, owner route allowlisting, progress, cancellation, a mid-page error, retry, and a changed filter. |
| L12 | apps/api/test/platform-workflows.test.ts:171–203 | The SQL fixture puts all included decisions at exactly the start boundary. Add mixed interior timestamps, a final subsecond row, descending tie-order checks, one empty range and a reversed range. |
| L13 | apps/web/src/features/agents/owner.ts:63–66, apps/api/src/services/actions/index.ts:113 | Client expiry projection handles pending only while the API also expires approved actions. On stale views these can disagree. Display the last refresh time and match the server rule for undispatched approvals. |
| L14 | apps/api/src/services/actions/index.ts:225–228 | Status accepts any string, so typos look like an empty inbox. Validate against the shared action-state enum and reject unexpected filters. |
| L15 | apps/web/src/features/agents/connection-card.tsx:28–33,196–208 | A revealed credential stays visible past expiry until hidden, closed or unmounted. Dismiss at expiry as pairing codes do in apps/web/src/features/agents/controls.tsx:149–155. This does not extend server validity. |
| L16 | packages/sdk/src/index.ts:4–23, apps/api/src/services/actions/index.ts:10–31, docs/actions.openapi.yaml:169–181 | Three proposal definitions can drift. Dot-segment and NUL exclusions are prose-only in the OpenAPI fields. Use shared fixtures for SDK, API and contract, including multibyte text near the API byte limit at apps/api/src/app.ts:128. |
| L17 | packages/mcp/src/index.ts:8–20, packages/sdk/src/index.ts:57–59 | All bridge failures have one generic message despite HTTP status being available. Map known denials, conflicts, throttling and temporary failures to safe categories. Preserve redaction and same-key retry guidance. |
| L18 | packages/mcp/package.json:4, packages/mcp/src/index.ts:24 | Manifest 0.0.0 differs from the advertised bridge version 0.1.0. Use a single release version or document distinct version meanings and test them. |
| L19 | .github/workflows/ci.yml:45–46, package.json:23 | CI builds packages and immediately runs check, which builds them again. Remove the redundant first invocation and compare clean CI timings. |
| L20 | .github/workflows/ci.yml:18 | The only job is intentionally gated to one public repository. A rename or privacy change skips all checks. Keep the cost guard and add an explicit skipped-status notice or a documented alternative required check. |
| L21 | Dockerfile.local:1–4, apps/api/Dockerfile:1–4, compose.yaml:3, .github/workflows/ci.yml:23 | Floating Node and PostgreSQL image tags mean rebuilds can differ. Pin reviewed digests and automate update review. Document OS package resolution for production worker rebuilds. |
| L22 | pnpm-lock.yaml:398,402,1221,1225,1235,1239,1566,1785,2544,2589,2593,2606,2610,2726,4700,4705 | Sixteen deprecation annotations span esbuild-kit, MetaMask SDK, QR, Safe gateway, WalletConnect, axios-retry and uuid. Upgrade parent packages in groups. Track remaining exceptions separately from advisories. |
| L23 | pnpm-workspace.yaml:9–17 | Explicit native build permissions and a version-specific Prettier release-age exception need periodic review. Record why the exception exists and remove it when unnecessary. No workspace preinstall, install or postinstall hooks surfaced in the reviewed manifests. |
| L24 | apps/api/test/actions.test.ts:37, apps/api/test/platform-workflows.test.ts:23, package.json:24 | A local green test run can skip database suites silently at the suite level when TEST_DATABASE_URL is absent. Add a required database test command that fails early if missing. CI already provisions PostgreSQL at .github/workflows/ci.yml:21–33. |
| L25 | .prettierignore:11–12, package.json:22–23 | Excluding all Markdown to preserve plans also skips maintained docs. Limit the exclusion to draft outputs or add a separate Markdown and link check. |
| L26 | apps/api/src/app.ts:418–421 | The organizer list awaits each request view sequentially. Batch dependent reads or use bounded concurrency after measuring query count for a full page. |
| L27 | apps/api/src/worker-main.ts:52, apps/api/src/background.ts:16–21 | Worker failures log only the queue name. Preserve secret-safe logging and add a bounded error class, duration and failure counter for triage. |

## Open questions requiring verification

These are hypotheses or missing measurements. Do not treat them as confirmed failures.

- **Q01 · Query cost.** apps/api/migrations/0003_agent_platform.sql:74–84 has connection/idempotency uniqueness. No explicit matching connection/time/ID index appeared for apps/api/src/services/agents/index.ts:117–120. Metrics also aggregate transitions before the final date filter at lines 128–137. Compare representative query plans and page latency before adding indexes or a terminal-time summary.
- **Q02 · Unused packages.** No direct production-source usage surfaced for apps/api/package.json:19,26,33 (CORS and Drizzle tooling), packages/github/package.json:18 (octokit) or packages/operator/package.json:19 (zod). Check implicit peers, tools and consumer packaging before removing anything. Framework and Solidity peers were excluded from this conclusion.
- **Q03 · Provider recovery.** apps/api/src/services/actions/github.ts:124–149 relies on provider metadata and exact returned Markdown. Confirm live behavior with an authorized fixture, including response loss and late readback. No external write was attempted.
- **Q04 · Hosting and proxy behavior.** apps/api/src/app.ts:131–137 and apps/api/src/services/actions/index.ts:175 depend on client address handling. Verify effective proxy trust and shared-IP limits under each host. Avoid trusting arbitrary forwarded headers.
- **Q05 · Runtime privileges.** apps/api/local-bootstrap.mjs:21–27 and supabase/harden.sql:3–12 apply broad grants and selected revocations. Test effective privileges after migrations on disposable local and hosted equivalents. Verify unrelated tables are inaccessible and protected evidence cannot be modified.
- **Q06 · A2A deadlines.** packages/a2a/src/index.ts:18–35 shows no explicit caller deadline. Verify the resolver and client transport defaults, cancellation and response caps before treating slow peers as bounded.

## Verification record

- Passed in this audit: git diff whitespace check and Prettier and ESLint checks on all six changed TypeScript/TSX files. Basic tracked Markdown relative-link scan found no missing file targets. It did not validate anchors or remote pages.
- pnpm audit reported **5 high and 7 moderate entries**, with 936 total dependencies reported. Production-only reported **5 high and 6 moderate**, with 675 total. The two ws major-line records share an ID. Do not sum full and production results. Advisory links above use the registry IDs. Recheck the registry at remediation time.
- No source edits, fixes, installation, build, migrations, test database changes, live provider operations, secret printing or deployment during this audit. The previous implementation run reported 79 passing tests. They were not rerun for this read-only review.

### Repeat the read-only checks from the repository root

```powershell
git rev-parse HEAD
git status --short
git diff --stat
git diff --check
git ls-files
git ls-files '*package.json' '*SKILL.md' '*AGENTS.md' '.github/workflows/*'
git grep -IlE 'BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[A-Z0-9]{16}'
rg -n 'deprecated:' pnpm-lock.yaml
pnpm audit --json
pnpm audit --prod --json
$files = @('apps/api/src/services/agents/index.ts','apps/api/test/platform-workflows.test.ts','apps/web/src/app/platform/actions.ts','apps/web/src/features/agents/dashboard.tsx','apps/web/src/features/agents/owner.ts','apps/web/test/owner.test.ts')
pnpm exec prettier --check $files
pnpm exec eslint --no-cache $files
```

### Later validation in an isolated checkout

These commands may write build files or test data. Use a disposable PostgreSQL database through TEST_DATABASE_URL. No live credentials are needed for the mocked GitHub cases.

```powershell
if (-not $env:TEST_DATABASE_URL) { throw 'Set a disposable TEST_DATABASE_URL first' }
pnpm check
pnpm exec vitest run apps/api/test/actions.test.ts apps/api/test/platform-workflows.test.ts apps/web/test/owner.test.ts packages/sdk/test/sdk.test.ts
pnpm test
pnpm build
```

After M14, run `pnpm test:e2e` against the isolated stack. Recheck H01–H03 after a frozen install. Record the resolved lockfile versions, affected runtime paths, browser download evidence and any accepted exceptions before changing the release call.
