# Worker operations

Use the [Docker preview](owner-preview.md) commands from the owner checkout. The Compose configuration is local only. It uses development database credentials and mounts key volumes. Never expose these ports publicly.

## Start and check

The init service runs migrations with administrator access and configures the restricted login before API startup. The runtime shares its network namespace to keep the runtime port private. The worker waits for both services, shares that namespace and polls GitHub actions every second. Other queues poll every five seconds. Stop the worker before replacing the API. Recreate both the worker and runtime when replacing the API.

```powershell
docker compose -p onleash-owner -f compose.yaml -f compose.local.yaml ps
Get-Content -Raw scripts/queue-status.sql | docker compose -p onleash-owner exec -T postgres psql -X -U leash -d leash -v ON_ERROR_STOP=1 -qAt
```

The report runs a read-only snapshot with a five-second statement timeout. Use the intended schema search path with a restricted database login outside Docker. Schedule it externally only after measuring query cost. It scans live and unresolved records.

- The API readiness probe verifies the migration ledger. Runtime and web probes check HTTP responses. The worker checks database readiness before new work, sharing a successful result for up to five seconds across queues. Failure pauses new claims while active leases finish. Heartbeat renewal also pauses. For Neon, [service checks](environment-boundaries.md#api-and-worker-startup) include role and grant checks. Investigate repeated failures before restarting or changing access. An unhealthy Docker container needs investigation. A failed health check alone does not restart it.
- `pending_owner` counts unexpired proposals awaiting approval. `ready` includes expired leases. `deferred` counts work waiting for a retry window. `leased` counts unexpired leases, including an uncertain write waiting for read-back. `needs_review` includes unresolved manual actions and dead webhooks.
- Investigate repeated expired leases, an increasing queue age or any manual review. The [queue report](../scripts/queue-status.sql) sets `actions.dispatch_warning` after 30 seconds of outstanding approved work and `actions.stalled` at 60 seconds, even if API readiness stays healthy. Pending owner decisions have a separate age and never trigger either signal.
- For the staging alert rehearsal, sample the queue at most ten seconds apart. Route the first warning to the monitored destination and escalate if the stall persists. Budget five seconds for the query and fifteen for delivery after the worst-case poll delay. Record the approval timestamp, first warning and actual receipt by the named contact. A poll failure, missing receipt or elapsed time over 60 seconds fails the rehearsal. The local check only reports a condition when invoked and sends no notifications.

The actions report counts distinct first claims, verifications, failures and manual reviews over the last 15 minutes. A retry of an earlier claim adds no new claim. For first claims it reports the 95th percentile of owner wait for comments and of approval-to-claim time, plus minimum lifetime left at claim, all in milliseconds. Missing samples return null. Use `oldest_approved_seconds` for the age of the oldest waiting approval, independent of expired leases or pending reconciliation. It returns zero when there are no approvals waiting. Shortest remaining time for queued approvals is in seconds and can be negative.
- If the worker is down, check database health and review worker logs, then run `docker compose -p onleash-owner -f compose.yaml -f compose.local.yaml up -d --no-build --wait worker`. Verify that due work drains. Never reset leases or resubmit an uncertain comment to force progress.

## Dispatch notifications

Run `node scripts/dispatch-monitor.mjs` under a separate supervisor with Node 22 and psql on PATH. Use a dedicated environment with a restricted read-only PostgreSQL service profile (PGSERVICE) targeting the intended database and schema. Configure DISPATCH_ALERT_URL privately with a dedicated HTTPS webhook for that environment. Never put it on the command line. Keep the monitor independent of the worker and alert separately on process exit or repeated notification failures.

The [monitor](../scripts/dispatch-monitor.mjs) samples the queue every ten seconds and sends JSON containing only `service` (onleash-dispatch), `status` and `observed_at` (UTC). Route `warning` immediately to the named contact, escalate `stalled`, investigate `unknown` as a monitoring failure and clear on `healthy`. A healthy startup is silent. The receiver must accept duplicate states and return a 2xx response within five seconds. Redirects are refused. Failed deliveries retry with the latest state on the next poll. Restarting resets in-memory state. Acknowledgement by the webhook alone cannot establish human receipt.

## Recover a missed wake

The dedicated worker polls PostgreSQL independently of enqueue notifications. An idle worker checks GitHub actions every second. A failed tick leaves the timer running. If the previous batch is still active the worker skips that tick. An unavailable database, a stopped worker, provider backoff or sustained saturation can still delay claims beyond a deadline.

The [local regression](../apps/api/test/actions.test.ts) uses the dedicated worker's timer settings, PostgreSQL 17 and a mocked GitHub provider. No enqueue wake ran and the first action poll was suppressed. With 60 expired proposals ahead of one fresh approval, the next poll claimed the approval in 2,053 ms with 297,900 ms remaining. One quota charge and one mock comment resulted. This single local observation covers the roadmap backlog fixture. Staging capacity, external latency and recovery during a process outage remain unverified.

The legacy Netlify prototype still has a separate fifteen-minute scheduled wake. It can miss five-minute approvals and is outside this drill. Use the dedicated worker for deadline-sensitive dispatch.

## Suspend one workspace

Apply migration 0029 and the runtime grants before starting the upgraded API and workers. Use a named operator database connection. Only the operator may append a status event. The API and worker can read the ledger. Managers see the suspension flag in workspace usage without the operator identity or case reference.

1. Run `node apps/api/dist/cli.js workspace status <workspace-uuid>` and verify the workspace and archival state.
2. Run `node apps/api/dist/cli.js workspace suspend <workspace-uuid> security CASE-123`. Choose one of `security`, `abuse`, `capacity` or `maintenance`. Use a numeric incident reference and keep incident details outside the ledger. Record the returned event ID. Repeating a suspension returns the current event.
3. Check outstanding leases and uncertain deliveries. Work already authorized may finish. Suspension blocks new grants, proposals, approvals and jobs, holds queued dispatch and allows reconciliation. Sign-in, permitted history, export and revocation remain available. Use the separate dispatch stop below when handling a publication incident.
4. Review the case, queued operations and current status before releasing the hold. Run `node apps/api/dist/cli.js workspace resume <workspace-uuid> <suspension-uuid> CASE-124 --reviewed`. A stale review fails. Eligible queued work may resume. Existing revocations, expiry, archival and independent dispatch stops remain in force.

## Stop and resume GitHub dispatch

Use the compiled CLI with a database operator connection. The runtime role can inspect dispatch events and cannot append them. Run `node apps/api/dist/cli.js dispatch stop global` or replace `global` with one workspace UUID. Record the returned stop ID. Use `dispatch status <scope>` to check local and effective state. A global stop overrides any workspace resumption.

A stop prevents new claims and retries for that scope. The worker checks again at final comment authorization. Requests already authorized can finish. Keep workers running to expire stale work and reconcile uncertain writes by reading GitHub. Review active leases, queued approvals, failed deliveries and manual outcomes before resuming. Unexpired approved actions remain eligible after resumption.

Use `node apps/api/dist/cli.js dispatch resume <scope> <stop-id> --reviewed` after the incident is resolved. The CLI rejects an obsolete ID, missing acknowledgment or unresolved in-flight leases. A manual review stays in the agent owner's Approvals queue until the owner records a final observation. Review decisions never enqueue a replacement.

## Execution rules

A connection accepts up to 20 outstanding unexpired requests. A duplicate proposal with the same idempotency key can still retrieve the original request. Return to polling when the limit is reached.

The dedicated and embedded workers process GitHub actions sequentially until the queue is empty, shutdown begins, or either batch limit is reached. Set `ONLEASH_ACTION_BATCH_COUNT` (default 10, maximum 100) and `ONLEASH_ACTION_BATCH_MS` (default 4000, maximum 120000) before startup. Invalid or nonpositive values use defaults. The time budget governs starting another claim. An in-flight action finishes under its existing lease and provider timeout. The worker yields until the next poll.

A separate sweep marks up to 50 expired pending proposals per poll, skipping locked rows. This keeps expiry cleanup out of the dispatch queue. Both tasks require an enabled action worker. The Netlify prototype keeps its existing shared five-round, 120-second drain and performs one bounded sweep afterward.

Migration 0019 stores the last workspace served in a single database row. Each claim locks that row, selects the next eligible workspace in UUID order and wraps at the end. Within a workspace the earliest expiry wins, followed by creation time and action UUID. Locked actions are skipped. Every claim advances the cursor, including cancellations and recovery. The transaction releases the cursor before any GitHub request, allowing concurrent provider calls. A stalled database transaction can still delay other claimers. No worker-local scheduling state needs restoration.

Migration 0009 keeps an attempt history. A worker reserves quota once. Explicit temporary failures before publication may schedule two more dispatch attempts with exponential backoff, jitter and provider delay headers. The action stays running with a future lease deadline and no lease token during that wait. The next worker rechecks the grant, policy, installation and expiry. A pause, revocation or expiry blocks a retry. This limit applies per action.

Migration 0022 limits each GitHub installation to 60 worker HTTP requests in a fixed one-minute window beginning with the first reservation. Token creation, lookups, publication, pagination and read-back each reserve a slot. A reservation stays counted even if the worker stops or a final authorization check cancels the request. This is an initial local ceiling, separate from connection quotas and subject to capacity testing.

An exhausted window or provider delay removes that installation from the claim queue until the window resets or the delay expires, whichever is later. Every worker also checks before each HTTP request. Already issued requests can finish. The longest observed provider wait wins, including Retry-After and an exhausted rate-limit reset on a successful response. A rate-limited response with no usable timing defaults to 60 seconds. Other installations continue independently. Inspect `platform_github_budgets` for `window_start`, `requests` and `blocked_until`. Do not clear a provider delay to accelerate a retry.

An expired dispatch lease with a token, or an uncertain write, permits only read-back. The [adapter](../apps/api/src/services/actions/github.ts) checks up to ten pages of 100 comments within its request deadline. It requires one exact match for the issue, GitHub App and marked body, then reads the comment back before recording a receipt. An incomplete search, ambiguous match or failed verification requires manual review. Check the target issue and operation marker in GitHub. Never automatically repost an uncertain comment.

## Recover a failed webhook

Use the [dead delivery endpoints](api-contract.md#signatures-and-webhooks) to inspect metadata in the affected workspace. Check the receiver's durable deduplication record by delivery ID before retrying. A missing acknowledgement can follow a successful external effect. Repair receiver availability first. Never edit the outbox URL or reset attempts. Migration 0026 allows one explicit recovery after automatic delivery ends. A 202 acknowledges scheduling only. If the delivery returns to the dead list with a retry timestamp, reconcile directly with the receiver and preserve the event ID.

## Crash rehearsal on 22 December 2026

The isolated local Compose project had empty queues and external dispatch disabled. Terminating only its worker process increased the restart count from zero to one. The replacement reported healthy after about 6.5 seconds with a fresh heartbeat. This is a local observation, not a hosted recovery objective.

[PostgreSQL tests](../apps/api/test/actions.test.ts) start a separate [worker process](../apps/api/test/crash-worker.mjs) with a disposable provider key and simulated GitHub responses. The parent terminates it after the claim, either before publication or after the provider has recorded the exact comment but before acknowledging it. The replacement cannot claim a live lease. After simulated expiry it reads back the result. No match requires manual review. One match yields one verified receipt. Both paths retain one charge and one dispatch attempt. No request reaches GitHub.

## Release and rollback

Stop existing workers and drain in-flight operations before applying migrations. Capture a database backup and separately secure the signing and runtime keys. The local restore rehearsal verifies a temporary copy only. Migration 0012 preserves the legacy ownership map and expires earlier dashboard sessions. Verify that each original owner has a matching membership. Older builds reject a newer ledger. Prefer a compatible forward fix. Do not downgrade an active queue or replay historical writes from a restored copy.

Docker sets `LEASH_EXTERNAL_WORKER=true` on the API only. The GitHub App key belongs on the worker. The OAuth client secret belongs on the API. Both services still use the local database and signing volume. The [hosted prototype](netlify-deployment.md) uses a different process model. Keep external dispatch disabled until an isolated installation and live recovery rehearsal pass.

## Design references

[pg-boss](https://github.com/timgit/pg-boss) and [Graphile Worker](https://github.com/graphile/worker) informed the PostgreSQL queue design. Onleash keeps the existing action ledger so that authorization, attempts and quota changes commit together. Retry timing follows [GitHub REST guidance](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api). This implementation uses the existing database driver and adds no queue service.
