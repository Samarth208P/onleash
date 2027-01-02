# Forecast monthly capacity

Run `node scripts/forecast.mjs docs/capacity.example.json` to check the [synthetic example](capacity.example.json). The projected worker usage is 3,000 of 4,000 seconds (75%). All sample allowances are fictional. The command reads one file locally and makes no service changes.

For an operational review, copy the example outside the repository. Use only aggregate readings from [local operations](local-operations.md) and the relevant provider dashboards. Keep identifiers, log lines and credentials out of the file.

- Use a single billing period of 28–31 days and set `days` to the number of completed days since it began. For different reset dates, calculate each resource against its own period and reconcile missing entries manually.
- Enter each approved allowance in the indicated unit. For counters, use cumulative consumption since the period began. The projection scales it by the ratio of period length to elapsed days.
- For database and backup storage, enter the opening size as `start` and today's size as `observed`. Only positive net growth is extrapolated. Check scheduled retention changes and unusual peaks separately.
- Leave an unknown resource out or use null. Missing readings and projections at or above 100% exit with status 1. Invalid data also fails. A partial maximum is a lower bound. Never use it to relax limits.
- Review projected units over allowance against current supplier pricing and any spending approval. The report makes no assumptions about tariffs and cannot enable paid usage. Daily workspace quotas and provider rate windows still apply independently.

## Daily usage reconciliation

Run `node scripts/forecast.mjs docs/capacity.daily.example.json` to check the [synthetic week](capacity.daily.example.json). On 2 February the fictional provider counted 100 API requests. The internal counter excluded four health checks. The forecast uses all 700 provider requests for the week and projects 2,800 requests with 3,200 left in the allowance.

1. Keep a private copy outside Git. Use one environment, one billing window and matching UTC cutoffs. Enter seven or more consecutive completed days from the start of the period. Review different reset dates separately.
2. Record independent provider and internal readings in whole units. Use daily increments for counters and closing sizes for storage. Set storage `start` to the opening size. Use `internal: null` for unavailable measurements. Missing provider readings prevent a forecast.
3. Review every delta (provider minus internal), including opposite changes on adjacent days. Check the [request summary](../scripts/request-summary.mjs) exclusions, retries, unit rounding and shared traffic. Only enter `health_checks`, `retries`, `rounding` or `shared_usage` when supported by evidence. The tool records the operator's explanation and cannot verify it.
4. Recheck `reporting_delay` once readings are final. Pending delays, missing internal readings, unexplained differences or projected use at or above 100% cause a nonzero exit. Negative headroom shows the projected excess. Retain the dated input, report and supporting evidence together.

### Local metering in January 2027

On 1 January at 05:58 UTC the [mixed trial](../apps/api/test/capacity-trial.mjs) ran with `--mixed-30`. Both HTTP counters recorded 61 responses, including 56 acceptances, two successes, two expected isolation denials and one intentional throttle. The two tenants verified 54 actions with 115 simulated provider calls and ten competing deliveries. The API returned 34,749 payload bytes. Worker elapsed time was 66,062 ms. The disposable schema grew from 1,703,936 to 2,768,896 bytes, including indexes.

The six remaining runs are scheduled for 11:30 local time on 2–7 January while signed in. Each uses the same frozen build and a fresh local database. Check each report's UTC date and both status histograms. A missed or failed day breaks the sequence. Keep the reports private. Payload bytes exclude protocol overhead. Worker elapsed time includes waits. Neither measures billed usage. Compare schema growth within each run, since these are separate databases. Reconcile provider readings and allowances separately before forecasting headroom.

Run `node scripts/report-trials.mjs DIRECTORY 2027-01-01` on the private directory containing the dated JSON files. The [weekly report](../scripts/trial-week.mjs) checks the frozen workload, client and server counts, timing samples and competing queues. It exits unsuccessfully for missing dates, incomplete UTC days, invalid readings or fewer than 30 on-time completions. It retains slower runs in the 30-per-minute tier. Expected access denials and throttling are part of the workload. The trial emits a record only after its assertions pass.

After 8 January 00:00 UTC, a complete week yields a tier for the [scaling review](#scaling-review) and a projection for one synthetic run per day in January. The projection excludes storage because each run starts from a fresh schema. Keep provider billing and backup measurements separate. Use the tier only with comparable workloads and agreed objectives.

### Import daily API request counts

Pipe the private API log export into `node scripts/forecast.mjs PATH --request-log`. Use a daily forecast file for PATH. Include the complete UTC window for every API replica exactly once. Use newline-delimited JSON with the original numeric millisecond timestamp in `time`. Do not use the local check's truncated sample.

The [streaming summary](../scripts/request-summary.mjs) fills null internal API readings in memory. Existing counts are compared without overwriting them. Readiness and health probes appear separately. A claimed health-check difference must match the probe count. No completion records for a date means missing coverage. A day with only probes has zero application requests. Malformed records, missing dates and mismatches prevent reconciliation and put a scaling review on hold.

Only aggregate counts enter the report. The command never writes back to the input file. Confirm log completeness and non-overlapping exports independently. A partial day with some requests is indistinguishable from a quiet day without provider evidence.

## Scaling review

Add the contents of the [fictional scaling example](scaling.example.json) as the top-level `scaling` field of a private [daily report](capacity.daily.example.json). Run `node scripts/forecast.mjs PATH` as above. The example supports 40 completed operations per minute under its fictional objectives. The second run at 60 misses throughput, latency and drain targets. Projected worker usage of 70% calls for review.

Before collecting data, agree on the peak rate, traffic mix, minimum sustained duration, receipt latency, backlog drain deadline and recovery objectives. Use the same release, environment, resource limits and mix throughout. Keep dated evidence for every run alongside the report. Include competing queues, bursts, delayed providers and multiple tenants. The tool cannot establish these conditions from aggregate counts.

- For each increasing target rate, record at least two independent runs. Count distinct verified completions during the sustained interval only. Round measured delays up to whole units. Include unexpected failures, missing or duplicate effects and tenant isolation failures in `errors`. Measure receipt p95 from approval to verification and drain from the last submission until backlog clears.
- Record recovery time from interruption until service is restored and verified. Measure data loss as the gap between the last recoverable committed state and interruption. Missing evidence must stay missing. Zero means a measured zero.
- The [review](../scripts/scaling.mjs) stops raising the measured limit at the first tier with any failed repeat. A negative margin means the declared peak exceeds demonstrated capacity. Reduce offered traffic or resolve the limiting resource before repeating the measurements.
- `hold` flags unresolved usage, a recovery miss, insufficient throughput or at least 75% projected consumption. `review` flags consumption from 50% to below 75% when all other objectives pass. Both exit nonzero. Inspect each resource's headroom and projected excess before considering costs. Apply the [admission policy](#apply-the-capacity-policy) independently.
- `within_targets` describes only the supplied measurements. The command cannot authorize spending, deployment or changes to admission limits. Reassess after a change in traffic mix, release, pricing or infrastructure.

## Mixed workspace burst trial

After building the packages and API, run `pnpm test:capacity` with TEST_DATABASE_URL pointing to disposable PostgreSQL on 127.0.0.1 without query parameters. The [standalone trial](../apps/api/test/capacity-trial.mjs) creates and removes a private schema. It starts a loopback HTTP server, uses separate API and worker connection pools, and exercises the action scheduler with its ten-item, four-second batch budget and one-second polling cadence. GitHub calls stay inside a local fixture with generated keys. Do not point this command at a database tunnel.

The declared synthetic burst is 24 simultaneous proposals across two workspaces, split 20 and four. Each submits one comment for approval and uses the remaining slots for repository reads. The trial repeats both comments with their original idempotency keys, checks two cross-workspace approval denials and tries one request above the busy connection's pending limit. The worker starts with all 24 actions queued. Each provider call incurs 25 ms of simulated delay. The busy installation receives one HTTP 429 with a three-second retry interval. The worker must advance the other installation during the delay, respect the retry interval and drain the backlog within the 30-second test timeout. A missing or duplicate receipt, usage charge, publication or unexpected retry fails the trial.

### Local results on 29 December 2026

At 807ec87, three fresh runs on Windows, Node 22.23.5 and PostgreSQL 17.12 produced these measurements in milliseconds. The HTTP columns measure round trips through response parsing. Approval excludes human review. Receipt time runs from proposal creation to receipt creation in PostgreSQL. Drain time starts when the worker starts and includes up to one polling interval of 50 ms for observing completion.

| Run | Burst | Proposal p50 / p95 | Approval max | Busy receipt p50 / p95 | Quiet receipt p50 / p95 | Drain |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 399 | 328.8 / 380.2 | 10.8 | 6206.7 / 6884.3 | 1501.0 / 1639.7 | 6853 |
| 2 | 288 | 202.0 / 278.9 | 5.0 | 5972.2 / 6906.0 | 1548.8 / 1689.8 | 6932 |
| 3 | 330 | 242.6 / 319.1 | 8.9 | 6129.1 / 6841.8 | 1554.9 / 1685.8 | 6846 |

Across the three runs, all 93 HTTP responses matched expectations. Each run produced 26 accepted responses including two replays, two approvals, two expected 404 denials and one expected 429. All 72 distinct operations had exactly one charge and one receipt. Each run made 55 simulated provider requests with one retry. All three schemas were removed. Nearest-rank p95 is the maximum for the four quiet samples per run.

This measures a short local burst with a deliberately delayed worker start. OPS-019 and QA-016 still require a declared peak, sustained mixed traffic including the other queues, real provider and network timings, resource headroom and repeatable recovery measurements before publishing supported throughput.

### Sustained local action traffic

Use the same disposable database setup and run `pnpm test:capacity --sustained`. After the initial burst, ten waves start at six-second intervals measured from worker startup. Each adds one read for the initially busy workspace and two for its peer. This reverses the traffic mix while the worker recovers. Each run covers 52 reads and two approved comments. The test fails if the generator falls a full wave behind, a response differs from the expected status, a charge or receipt is missing or duplicated, or draining exceeds 30 seconds after the last sample.

Three runs on 29 December 2026 produced the following measurements in milliseconds. Wave proposal times cover the 30 additional reads. Receipt times cover all 54 actions split by workspace. Final drain starts immediately after the last queue sample.

| Run | Burst proposal p95 | Wave proposal p50 / p95 | Approval max | Busy receipt p50 / p95 | Quiet receipt p50 / p95 | Final drain |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 283.6 | 9.4 / 22.9 | 5.2 | 5801.4 / 7285.7 | 420.4 / 1624.9 | 1572 |
| 2 | 305.6 | 9.4 / 16.2 | 5.9 | 5732.4 / 7332.6 | 494.7 / 1673.1 | 1667 |
| 3 | 315.1 | 9.4 / 25.4 | 7.4 | 5833.4 / 7308.4 | 445.3 / 1661.8 | 1618 |

All 183 HTTP responses matched expectations, including six cross-workspace denials and three pending-limit rejections. All 162 actions verified exactly once. Each run made 115 simulated provider calls. The largest observed wave start delay was 15.6 ms. Immediately after each wave the outstanding counts were 13, then three for eight waves, then four. These samples exclude peaks between observations. This local action-only trial leaves mixed throughput and competing queues unmeasured.

### Competing queues on 30 December 2026

Run `pnpm test:capacity --mixed-30` and `pnpm test:capacity --mixed-60` against disposable local PostgreSQL after building. Each run starts with 24 actions across two workspaces, then submits ten waves six seconds apart with three or six reads each. The fixture allows 50 calls per connection for mixed runs. Production quotas stay unchanged. Each run also checks ten signed denials and ten webhook deliveries without provisioning agents. The simulated provider adds 25 ms of latency and throttles one installation for three seconds.

| Reads submitted per minute | Verified in minute | Wave p50 (ms) | Wave p95 (ms) | Final drain (ms) |
| --- | --- | --- | --- | --- |
| 30 | 30 | 396 | 1,608 | 1,628 |
| 30 | 30 | 345 | 1,552 | 1,588 |
| 60 | 60 | 594 | 25,755 | 3,986 |
| 60 | 60 | 539 | 25,734 | 3,984 |

Wave latency runs from approval to verification. Across four runs on Windows with Node 22 and PostgreSQL 17.9, 276 actions each produced one charge and one receipt. All 304 HTTP responses matched expectations including eight cross-workspace denials and four pending-limit rejections. Eight simulated comments were published. The higher rate incurred a second deferral and p95 rose above 25 seconds. The trial checks that retries respect their deadlines. Neither rate is an agreed peak or a production guarantee.

### Low usage trial on 1 January 2027

For the requested low usage profile, the trial used the lower measured tier of 30 reads per minute after a 24-action burst. Each run used two workspaces, ten competing checks and ten webhook deliveries, 25 ms simulated provider latency and one three-second throttle. The local targets were 30 verified reads within 60 seconds, approval-to-verification p95 at most five seconds and final drain within ten seconds.

| Run | Verified in minute | Wave p50 (ms) | Wave p95 (ms) | Final drain (ms) |
| --- | --- | --- | --- | --- |
| 1 | 30 | 434 | 2,295 | 1,609 |
| 2 | 30 | 453 | 2,331 | 1,673 |

Both runs passed. All 122 HTTP responses matched expectations, including four cross-workspace denials and two deliberate quota rejections. The 108 distinct operations each produced one receipt and one usage record. The runs used 230 simulated provider requests. These measurements cover the local mixed workload. Hosted throughput, network latency and billing headroom still require separate evidence.

## Apply the [capacity policy](DECISIONS.md)

Record the review time, period, limiting resource and rounded-up percentage. Set `ONLEASH_CAPACITY_PERCENT` on every API replica to the report's highest percentage and restart through the normal deployment process. This step is manual. Check the public `GET /v1/platform/capabilities` response after each change.

| Percentage | State | Effect |
| --- | --- | --- |
| Below 50 | normal | Standard admission |
| 50 to below 75 | review | Check the limiting resource and growth trend |
| 75 to below 90 | reduced | Pause new research jobs |
| 90 or more | limited | Also pause new accounts, organizations, agents and action proposals |

Existing work can drain. Existing sign-in, review, denial and revocation remain available. Clients can retrieve work with the original idempotency key. A malformed nonempty value selects limited mode. Blank means unmeasured and leaves admission open for local development. Before reducing restrictions, obtain a complete fresh reading and verify the resulting state. Repeat daily and after unexpected spikes.

## Free hosting review

Reviewed 28 December 2026 for an isolated rehearsal. No paid upgrades are authorized. Keep the continuous worker local. These estimates assume a fresh allowance and exclude other projects, builds, redeploy overlap and traffic. Check actual balances before any hosted run.

| Service | Published limits and terms | Effect on this deployment |
| --- | --- | --- |
| Vercel Hobby | [Section 4](https://vercel.com/legal/terms) limits use to personal or non-commercial projects. [Daemon limits](https://vercel.com/docs/daemons/limits) allow 5 active CPU-hours and 420 GB-hours of memory monthly. Idle instances count. Either limit can stop the worker. | The [one-instance configuration](../vercel.api.json) needs 720 GB-hours over 30 days at 1 GiB. Memory alone limits operation to 17.5 days. Preview deployments cannot run daemons, so a successful Preview probe verifies connectivity only. |
| Vercel Pro | The [Pro platform fee](https://vercel.com/docs/plans/pro-plan) is $20 monthly including $20 usage credit. Additional seats, add-ons and overages can increase cost. | For a commercial service, price the actual daemon runtime and all web and API usage. The [16 vCPU and 32 GiB concurrency limits](https://vercel.com/docs/daemons/limits) describe capacity, not prepaid runtime. |
| Render Free | [Free services](https://render.com/docs/free) include 750 web instance hours per workspace per month. Web services sleep after 15 minutes without inbound traffic. Free Postgres expires after 30 days. | The [continuous queue consumer](https://render.com/docs/background-workers) needs a background worker, which requires [paid compute](https://render.com/pricing) separate from any workspace fee. A sleeping web service cannot guarantee lease recovery. |
| Neon Free | [Free database limits](https://neon.com/pricing) include 1 GB of storage and monthly allowances of 100 CU-hours and 5 GB transfer per project. | If polling prevents suspension, 720 hours at 0.25 CU consume 180 CU-hours. Even without bursts, the allowance covers only 400 active hours. Keep load tests on local PostgreSQL. |
| Supabase Free | [Billing policy](https://supabase.com/docs/guides/platform/billing-on-supabase) limits free projects across organizations to two for owners and admins. [Pricing](https://supabase.com/pricing) lists 500 MB of database space per project. | Two active projects were visible during inventory. Assume no spare slot until verified. Keep production data separate. |

A seven-day run at the same sizes would consume at least 168 GB-hours of worker memory and 42 CU-hours of database compute if continuously active. That estimate excludes active CPU and does not approve a run. Before scheduling one, verify service eligibility, remaining quotas, a stop time, operator access and a tested shutdown. Confirm the worker has stopped and the database returns to idle afterward. For commercial operation, budget for Vercel Pro or a paid Render worker and web services, plus database costs. At [Neon Launch rates](https://neon.com/pricing), 180 CU-hours at $0.106 plus 1 GB-month at $0.35 totals $19.43 for the database alone, excluding history, backups, extra transfer and bursts. Confirm the selected contract, measure peak usage and price recovery storage before purchase. The personal trial remains on isolated free resources with the continuous worker local.

## Proposed migration from owner preview

This is a design for SAAS-013. Prices, a provider, rollout dates and paid tiers are undecided. Preview continues without collecting payment details.

### Preserve existing access

At a future approved cutoff, record each existing workspace ID once against a versioned preview policy. Preserve that policy for these workspaces until an owner explicitly opts into another plan. Renaming a workspace, rotating a key, accepting an invitation or transferring ownership keeps the same assignment. Newly created workspaces use the published default at creation. A new workspace cannot inherit another workspace's exception by reusing its name.

The [current server policy](../apps/api/src/plan.ts) allows three owned workspaces per account. Keep that account limit independent of workspace changes. Each preview workspace gets five members, five connected agents, one installation and twenty outstanding proposals. Fifty daily executions include at most ten comments. Reset both counters at 00:00 UTC. Keep paused seats, shared execution counts and per-connection limits consistent with the current rules. A higher allowance never changes a permission, approval requirement, provider budget, suspension or service capacity restriction.

### Change a plan safely

1. Show the owner the existing and proposed limits, effective time and any overages. Require fresh owner authentication and explicit acceptance. Record the workspace, actor, previous and new policy versions, reason, effective time and a unique operation ID.
2. Serialize changes per workspace and check the expected previous version. Ignore duplicate operations and reject stale ones. Apply an upgrade only after confirmation. Schedule a reduction at the disclosed boundary. Reuse existing reservations and keep the original UTC day for retries.
3. If current usage exceeds a reduced limit, display the overage and block additions in that category until usage falls within bounds. Preserve sign-in, history, permitted exports, revocation and removal. Keep existing memberships intact. Recheck quotas at dispatch and reconcile any operation already sent.
4. During migration, compare proposed assignments and usage with the current server snapshot in read-only mode. Halt rollout on missing mappings or mismatched counts. Restore the prior assignment by recording a compensating change. Preserve accumulated usage and the audit trail.

Before enabling any change, rehearse duplicate and out-of-order events, transfer during an upgrade, a downgrade over each limit, midnight retries and rollback in isolated workspaces. Verify unchanged counters and unaffected neighbors. Provider reconciliation and cost approval remain separate work under FUT-007.
