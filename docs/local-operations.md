# Local operations

See [monthly capacity forecasting](capacity.md) for resource projections and admission thresholds.

Start Docker Desktop and run `node scripts/local-up.mjs --build` from the repository root after changing application code. On subsequent starts use `node scripts/local-up.mjs` to reuse the built image. Include `--github` to load the private test configuration. Startup briefly stops the worker and runtime, waits for service health, then runs the local checks. See the [Docker guide](owner-preview.md) for individual commands. Local scripts are test or administration clients. All application services and PostgreSQL run in Docker. No public deployment is required.

## API request logs

For a completed request, use the server-generated `X-Request-Id` response header to find the matching `requestId` in the API log. Each completion records the method and route template in `operation`, HTTP `statusCode`, rounded `latencyMs` and a fixed outcome (success, redirect, rejected or error). Unknown routes use `unmatched`. An error response can include the same ID as `request_id`. This ID identifies one HTTP exchange. It is separate from an onboarding request or worker lease.

Share only the ID and time when investigating a request. Never paste an actual participant URL, header set, provider response or request body. The application log excludes them. Separately check proxy and hosting logs before release.

## Health and alerts

The local report separates readiness probes from application traffic. `recent_api_traffic` summarizes up to the last 5,000 API log lines within 15 minutes, excluding health and readiness probes. It counts 4xx responses as rejected and 5xx responses as errors. Empty samples have null percentiles. Null traffic means log collection failed. Older builds without completion logging cannot establish request volume.

Database size is in bytes. Compare server-wide client connections with max connections and track the service's open connections, active queries and lock waiters. The local API and worker each use a pool of up to ten connections. These figures cannot measure client-side queue depth. The provider section shows the fewest calls left under the local 60-per-minute GitHub installation budget, blocked installations and longest wait in seconds. With no active binding, remaining capacity is unknown. Provider account quotas and hosting storage ceilings require separate measurements.

Run `node scripts/local-check.mjs` to check all five containers, API readiness, selected database privileges and queue counts. A nonzero exit indicates a failure, expired lease, an item needing review, dispatch waiting at least 30 seconds after approval or a queue due for at least 60 seconds. Run `node scripts/local-check.mjs --load` for 60 readiness probes at concurrency four. This measures HTTP and database readiness only. It does not establish capacity for agent work. See [worker operations](worker-operations.md) before retrying uncertain actions.

## Database and recovery

The one-shot initializer migrates with the local administrator and generates a runtime password in the API key volume. Normal services use `onleash_runtime`. That role can read the migration ledger and append evidence. It cannot update or delete audit entries, decision rows, action transitions or receipts. Both services still share a login, and tenant authorization remains application-enforced. The loopback administrator password is for local development only.

Run during an idle window.

```sh
node scripts/docker-restore-check.mjs backup
node scripts/docker-restore-check.mjs verify BACKUP_ID
```

The first command records an encrypted PostgreSQL custom archive only after a successful test restore. The second authenticates the stored bytes and restores into a fresh scratch database, compares checksums and selected row counts, then drops that scratch database. Neither command replaces the active database. The default mode without arguments is ephemeral.

The archive lives in `~/.onleash/backups`. Its matching AES-256-GCM key is in `~/.onleash/recovery-keys`. Both directories are initially on this device. Keep separate protected off-device copies for recovery after a disk loss. The tool operates in memory with a 128 MiB archive limit. It does not include Docker signing, seed or shared-secret volumes, OAuth credentials, grants or roles. Preserve these separately. A database copy alone cannot recover signing authority. Reapply role permissions after a restore and review outstanding actions before enabling workers. Do not replay uncertain provider operations.

### Local rollback drill

Build the candidate and a trusted previous revision in separate checkouts. In each, run `pnpm install --frozen-lockfile`, `pnpm build:packages` and `pnpm --filter @leash/api build`. Keep both checkouts intact. The [drill](../apps/api/test/rollback-trial.mjs) imports executable modules from the previous checkout.

In the candidate checkout, set `TEST_DATABASE_URL` to a disposable PostgreSQL 17 instance on `127.0.0.1` with no query parameters or tunnel. Use a local test administrator able to create schemas and login roles. Run `pnpm test:rollback <absolute-path-to-previous-apps/api/dist>`. The drill creates a random schema and two restricted logins, applies the candidate migrations and grants, and removes its schema and roles on exit. Discard the instance if interrupted.

The candidate completes one simulated GitHub write, loses the acknowledgement for another and queues a read. After a global stop, the previous build checks its own migration and role requirements, reads both histories and rejects cross-workspace access. It must refuse early resumption, recover the uncertain write by reading it back and leave the read queued until reviewed resumption. A revoked connection must stay denied with zero usage. Expect two publications and three verified actions with receipts and usage records.

Append `--rehearse` to include an alert in the same drill. The worker leaves the approved read waiting while the monitor polls the actual queue every 500 ms. The receiver is in memory. The drill requires a warning within 45 seconds and a healthy transition after reviewed resumption. Canary timing includes role checks, the revoked-access probe and the first verified comment. Warning timing starts with the candidate still listening. Recovery runs from warning receipt to the healthy notification.

Each compiled API runs in its own [child process](../apps/api/test/rollback-api.mjs) with the restricted API login. The client opens a fresh loopback HTTP connection per request. After the stop, the candidate exits and the previous build binds the same address and port. Startup covers process creation through listening. Switch time covers the interval from stop completion through the first successful history read on the previous build. It includes shutdown, module loading, startup and role checks. Workers run in the parent with simulated providers. This tests a local API restart and excludes hosted routing, web deployment and worker process startup.

1 January 2027 · The candidate started in 1,748 ms. The canary took 1,939 ms and the monitor warned after 30,446 ms. Dispatch stopped in 5 ms. The separately compiled 6f52f4d API started in 1,759 ms and served the switch check at 1,927 ms. Warning to healthy took 2,092 ms and rollback through final assertions took 2,094 ms after the stop. Two simulated publications produced exactly two comments. All three operations verified. A repeat after rebuilding the API and its dependencies switched in 2,175 ms and finished verification in 2,347 ms with the same counts.

31 December 2026 · QA-017. The local candidate based on 6f52f4d passed the canary in 424 ms. Warning arrived after 30,502 ms. The stop took 6 ms, warning to healthy took 6,855 ms and rollback through final assertions took 6,857 ms after the stop. Three operations verified with two simulated publications. This earlier run used in-process requests.

On 29 December 2026, three runs from `632691e` back to `bee4c3b` took 2,237, 2,225 and 2,254 ms. `rollbackMs` measures time after the stop through the final checks. Both builds shared worker source and the same migration ledger. The drill invokes workers directly in one process and excludes deployment, process restart and traffic switching.

30 December 2026 · OPS-015. The current API and worker used disposable PostgreSQL 17.9, then loaded a separately compiled archive of 6f52f4d with frozen dependencies. After the stop, checks finished in 1,985 ms. All three operations had a receipt and usage entry, both simulated comments appeared exactly once, and the revoked grant had zero calls. This tests compatible code on ledger 0046. Process restart, traffic switching and the signed release artifact remain part of QA-017.

### Signed delivery recovery drill

From a checkout with the frozen dependencies installed, run `pnpm build:packages` and then `pnpm test:restore`. Use a local Docker engine with the exact PostgreSQL 17 image pinned in [Compose](../compose.yaml) already present. The [launcher](../scripts/restore-trial.mjs) refuses a remote Docker endpoint, disables image pulls and creates a disposable container on a random loopback port. It overrides the test database URL for the child process. No project database volumes or real recovery keys are used.

The [API test](../apps/api/test/api.test.ts) issues a synthetic signed result. A loopback receiver commits it, but the sender loses the acknowledgement. The [restore fixture](../apps/api/test/restore-fixture.ts) seals a custom-format schema dump and a generated signing key separately in memory. It restores a new database in one transaction, with no background worker. It checks the migration ledger, compares the pending delivery with the source, verifies the original delivery and nested result and checks a fresh challenge against the original public key. Only then does the test retry the same delivery. A passing run requires one receiver record, two attempts, a successful duplicate acknowledgement and no additional queued delivery. The original source must remain pending and unchanged.

30 December 2026 · OPS-013 and OPS-014. Three runs on the pinned PostgreSQL 17 image restored all 56 tables and 60 rows from each snapshot. Counts and SHA-256 digests over sorted JSON rows matched before reconciliation. Each run deliberately committed one extra login challenge after capture. That row was absent in the restored copy and present in the source. No captured rows were missing. Each run verified the earlier signed evidence and a fresh signature. The receiver recorded one effect across both attempts.

| Run | Restore through integrity checks (ms) | Through reconciliation (ms) | Capture start to simulated outage (ms) |
| --- | ---: | ---: | ---: |
| 1 | 1,108 | 1,149 | 382 |
| 2 | 1,007 | 1,047 | 374 |
| 3 | 956 | 998 | 361 |

The last column bounds the age of this fresh snapshot. It does not predict losses between scheduled backups. The owner requested measurements only. Production recovery objectives remain undecided. The fixture excludes end-user access recovery and provider outages.

On 29 December 2026 the local run recorded 743 ms from scratch database creation through migration verification. One delivery, two attempts and one receiver record were observed. The container was removed. The timer excludes capture, recovery of external credentials, reconciliation and service startup. The receiver stayed running throughout. This does not measure a hosted recovery objective, independent key custody, restricted database grants, physical data loss or GitHub write recovery.

### Local backup expiry

Run `node scripts/docker-restore-check.mjs inventory` in a private operator session. It reads both local directories and opens matching encrypted archives one at a time. It prints only counts and accepts no additional arguments. It never starts a restore or deletes a file. Missing or inaccessible directories fail the command.

Use `node scripts/docker-restore-check.mjs retention` to check deadlines separately from schedule coverage. Run it for each project more often than once per day to catch the warning. It accepts no arguments and makes no changes. Exit 2 means at least one retained pair has 24 hours or less remaining. The `dueWithinDay` count is a subset of `retained`. The `nextExpiryUtc` field reports the earliest authenticated deadline among retained pairs, or null if none remain. Review the expired and invalid counts separately. Exit 1 takes precedence for overdue, invalid, unmatched, unexpected or legacy entries and unavailable inventories. Check holds and independent recovery coverage before any retirement. Exit 0 means there are no deadline or inventory exceptions. An empty store can pass this check, so also [verify schedule coverage](#monitor-recurring-backups). No monitor is installed automatically.

Review `expired` pairs individually. `retained` counts pairs inside the seven-day window. `legacy` requires independent age evidence. Resolve `invalid`, `missingKeys`, `missingArchives` and `unexpected` entries privately before relying on coverage. Invalid pairs include unsafe links and unreadable archives. Unexpected entries are files or directories outside the naming convention. Counts alone cannot prove restorability or identify remote copies.

The [local Docker check](../scripts/local-docker.mjs) pins the selected context’s local socket or Windows named pipe for the entire backup or restore. Unset `DOCKER_HOST` before using these operations. Read-only inventory, retention and coverage checks run without a daemon.

New archives include the original creation time and the backup identifier inside the authenticated payload. Verify refuses these archives at 168 hours. A copy keeps its original deadline. Use the same identifier on each authorized storage location. Preview one pair before deletion.

```sh
node scripts/docker-restore-check.mjs expire BACKUP_ID
```

Only after checking holds, inventory and independent recovery coverage, repeat the command with `--apply` to delete that expired pair permanently. It removes the per-archive key first. If file removal fails, confirm the state of both files before recording completion. No other copy is removed. The command rejects linked files and mismatched identities. A legacy envelope lacks a bound identifier and creation time. Compare [dump header evidence](retention.md#legacy-capture-review) with the original capture record before any restoration or manual retirement. Never infer age from the date a file was copied.

The default Compose project is `onleash-owner`. Set `ONLEASH_RESTORE_PROJECT=onleash-rehearsal` for rehearsal. Its archives and keys live under `~/.onleash/rehearsal/backups` and `~/.onleash/rehearsal/recovery-keys`. Run inventory separately for each project. A missing directory makes the inventory unavailable.

New backups authenticate the project name. Copying a pair between projects makes it invalid at the destination. Verification and expiry refuse it. Older pairs have no authenticated project name and remain readable only from the original owner paths. Check capture records before processing them because earlier rehearsals could use those paths too. No files move automatically. This command does not schedule backups or inspect hosted storage.

### Scheduled backup rehearsal

On 28 December 2026 at 15:52 UTC, Windows Task Scheduler ran a single limited-privilege task against the isolated rehearsal project at revision `3ddaa07`. The first launch could not find the shell and created no archive. Using the installed Windows PowerShell executable by absolute path returned exit code zero. The temporary task was removed and Docker Desktop was stopped afterward.

To repeat the check with an approved time and retention plan, use the repository root as the working directory. Start Docker Desktop and confirm the rehearsal database is healthy. Check that the two rehearsal folders above are private. Record the inventory and the existing filenames privately. Schedule the following PowerShell action once under the operator account with Node and Docker available. Use a trusted absolute Node path in the task.

```powershell
$env:ONLEASH_RESTORE_PROJECT = 'onleash-rehearsal'
& 'C:\Program Files\nodejs\node.exe' scripts/docker-restore-check.mjs backup
exit $LASTEXITCODE
```

After the task exits successfully, remove the one-time task. Confirm exactly one new archive and matching key appeared. In a separate shell, set the rehearsal project again before running these checks with the new identifier.

```powershell
$env:ONLEASH_RESTORE_PROJECT = 'onleash-rehearsal'
node scripts/docker-restore-check.mjs verify BACKUP_ID
node scripts/docker-restore-check.mjs expire BACKUP_ID
node scripts/docker-restore-check.mjs inventory
```

The stored archive restored into a fresh scratch database with matching checksums for all 42 migrations and matching entity counts. Expiry preview retained the pair. The inventory went from one to two retained pairs with all other counts zero. Folder and file permissions allowed only the operator, local administrators and SYSTEM. The [expiry tests](../apps/api/test/backup-expiry.test.ts) exercised the seven-day boundary using disposable files. No real pair was deleted.

### Monitor recurring backups

Keep a fixed UTC start time and interval for the schedule. Run the following in a separate monitoring job after the capture should have finished, even when the scheduler reports failure. Supply the original first scheduled start in UTC with milliseconds and the interval in whole minutes. For example, a daily check for the rehearsal project uses

```powershell
$env:ONLEASH_RESTORE_PROJECT = 'onleash-rehearsal'
node scripts/docker-restore-check.mjs coverage 2026-12-28T00:00:00.000Z 1440
exit $LASTEXITCODE
```

The command authenticates both the capture time and project inside each retained pair. It requires a capture in the current interval and another in the preceding interval. The first run alone returns a nonzero status. An extra capture in one interval cannot fill a missed interval. The maximum interval is 5,040 minutes so both windows fit inside the seven-day retention period.

Investigate a nonzero exit using the counts and the scheduler's last result. Invalid, missing, expired, legacy or unexpected entries require review. No identifier or key is needed in monitoring logs. The check cannot distinguish a manual backup from a scheduled one in the same window. Verify the scheduler history separately. Continue scratch restores and review expired pairs before deletion.

On 28 December 2026 at 16:06:58 and 16:07:59 UTC, one limited-privilege Windows task ran twice at a one-minute interval against the isolated rehearsal database. Both executions returned zero. Each capture verified the scratch restore before writing the pair, then compared both stored files with the verified bytes. The monitor reported only the current interval and returned 1 after the first run. After the second it reported both intervals and returned 0.

Separate stored restores matched all 42 migration checksums and entity counts. Both expiry previews retained the new pairs. The inventory increased from two to four retained pairs with every exception count zero. File access was limited to the operator, administrators and SYSTEM. Disposable [expiry and coverage tests](../apps/api/test/backup-expiry.test.ts) checked the seven-day boundary, duplicate captures in one window and damaged copies. The task was removed and Docker stopped. No ongoing local or hosted backup schedule was installed.

### Legacy restore verification

For an older pair, confirm its capture time independently from the original operator record. Use UTC to the second in the form `YYYY-MM-DDTHH:mm:ssZ`. Stop if the time or identity is uncertain.

```sh
node scripts/docker-restore-check.mjs verify BACKUP_ID --legacy-captured-at CAPTURE_TIME_UTC
```

The verifier checks the timestamp against the PostgreSQL custom dump header before creating the scratch database. It refuses future dates, ages of 168 hours or more, unreadable headers and mismatches. This option cannot override the date on a current archive or authorize deletion. A timestamp match alone cannot establish which pair an operator intended to restore.

## Managed agent lifecycle

Use an owner bearer token issued within the past five minutes. Read `GET /v1/platform/agents/{id}` and send its current fingerprint as JSON to `POST /v1/platform/agents/{id}/keys/managed`. The runtime proves control of the current key and a newly derived key. The agent ID stays stable, its endpoint changes, active connections are revoked and pending or approved actions are cancelled. Reconnect with fresh consent. A stale fingerprint receives 409. This rotates a derived key under the existing seed. A compromised seed requires separate recovery.

Read `GET /v1/platform/agents/{id}/audit` with an optional `before` cursor from `next_cursor`. Pages contain up to 50 lifecycle events. History starts with migration 0010. Provider outcomes remain in action receipts. The trail is append-only to the application for updates and deletes, but does not protect against a malicious database administrator.

## Private GitHub fixture

Use only a dedicated private repository named `onleash-local-fixture` with issue number 1 in the personal account. Start the local registration helper with `node scripts/github-local.mjs YOUR_LOGIN` and open http://127.0.0.1:3199. It listens for 30 minutes. Register the private app and install it on **Only select repositories**, choosing the fixture alone. It requests issue access for the approved-comment flow. Verification uses a read token and does not post comments.

Start the local stack with all bundled migrations through 0046 and actions disabled first. For an existing fixture, revisit the helper and verify the installation again. Legacy environment IDs do not activate a binding. On successful verification, the helper records the binding in the local Compose database for the fixture organization and writes ignored files `.leash/github-local.json`, `.leash/fixture-org.json` and `.env.github-local`. Treat them as secrets. To activate the configured app, stop the worker first and run the following from this checkout.

```sh
docker compose -p onleash-owner -f compose.yaml -f compose.local.yaml stop worker
docker compose --env-file .env.github-local -p onleash-owner -f compose.yaml -f compose.local.yaml up -d --no-build --wait --wait-timeout 150
```

Sign in at http://localhost:3000/platform. Keep the same hostname throughout login. Test only with synthetic data. To return to disabled actions, recreate using the original Compose commands without the fixture environment file. Remove the installation from GitHub when retiring the fixture.


After fixture registration, run `node scripts/github-local.mjs YOUR_LOGIN --check` to verify the selected installation and private issue. Run `node scripts/local-up.mjs --github` and then `node apps/web/test/github-fixture.mjs` with workspace dependencies and SDK built. The latter creates a disposable local owner and managed agent, pairs a scoped client, verifies a live issue receipt, rejects a synthetic comment and checks revocation. It leaves local records for audit and does not approve any GitHub write.

## Installation removal rehearsal

On 27 December 2026 the read-only `--check` verified one selected installation, one private repository and issue 1. The subsequent local binding check failed. The fixture organization existed but the owner database had zero GitHub bindings. Actions were disabled on the API and worker. The owner chose to leave access unchanged. The disposable `--check-reads` result below establishes provider read behavior only. Use the [separate test installation](owner-trials.md#3-prepare-a-second-github-installation-gh-015) for GH-015.

On 25 December 2026 the [two-workspace test](../apps/api/test/github-installations.test.ts) queued a repository read in each workspace, then submitted two simultaneous signed removal deliveries for one installation. PostgreSQL stored one delivery. The affected read was cancelled without an attempt, charge or receipt. A new read was denied. The second installation completed both its queued read and a subsequent read against its own repository.

The provider responses and signed event were simulated. A separate live read verified the single selected private fixture. The local helper deliberately accepts only one installation. To finish GH-015, use two independently authorized installations in the hosted test environment. Record the installation and repository separation, signed removal, revoked read denial and unaffected receipt using sanitized evidence. Keep the personal fixture isolated.

## Single approved comment on 1 January 2027

Codex used the local app and disposable PostgreSQL on the working tree based on 6f52f4d. On 31 December 2026 the separate live read trial passed for one selected private fixture repository and issue 1. It rejected an unrelated repository and denied publication under read-only consent.

The owner then authorized one comment on the same fixture. A dedicated local harness checked the installation, private repository ID, open issue and exact approved body. It submitted the proposal (202), approved its digest (200) and created an exclusive attempt record before issuing the sole comment POST. GitHub returned 201 with comment ID **8274257099**. The harness discarded that acknowledgement before the worker saw it. The one-write authorization has been used. Do not post again.

The worker reported `unknown` and recovered to `verified` by reading the existing comment. An independent read token confirmed one additional comment and exactly one matching body with the action marker. The [SDK receiver](../packages/sdk/src/index.ts) matched the approved digest, action, connection, app, issue, receipt ID, URL and text. The ledger held two attempts (dispatch and reconciliation), one execution charge and one receipt. Revoking the disposable grant returned 200. A fresh proposal returned 403 with no further provider request. The historical receipt still matched.

This trial used a synthetic local session and fixture binding. It leaves production OAuth, installation consent, deployed worker verification and an independent developer trial open. No candidate worker or public registration was enabled.

## Isolated GitHub and MCP read trial

Use a dedicated private fixture with one selected repository and issue 1 as described above. Build the packages with `pnpm build:packages`. Set `TEST_DATABASE_URL` to disposable loopback PostgreSQL and run `node scripts/github-local.mjs YOUR_LOGIN --check-reads` from the checkout with the ignored fixture configuration. The command checks fixture ownership, selection and issue access before launching the [workflow test](../apps/api/test/platform-workflows.test.ts). Ordinary test runs skip this live case.

On 22 December 2026, ff624d1 exercised the current API and worker on a temporary schema. The agent runtime was simulated. An unselected repository and a comment proposal returned 403 before queue admission or provider calls. The selected repository and issue reads reached GitHub and produced verified receipts. The test allows only narrowly scoped read tokens and GET requests to the fixture and issue. It never posts a comment.

The [stdio client](../packages/mcp/test/fixture-client.ts) used @modelcontextprotocol/sdk 1.32.2 with the compiled @leash/mcp 0.1.0 bridge. A one-use code was exchanged for a scoped credential. The bridge received only the loopback API origin, connection ID and scoped token as application configuration. The client discovered proposal and status tools, submitted an issue read and confirmed the verified receipt. Revoking the token denied both status and a fresh proposal without another provider call. Closing the client ended the transport and further tool discovery failed. Disconnecting alone does not revoke a credential. Other clients and remote transports remain unverified.

This trial uses one installation. A second independent installation, live comment approval and hosted integration remain separate checks.
