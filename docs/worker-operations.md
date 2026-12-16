# Worker operations

Use the [Docker preview](owner-preview.md) commands from the owner checkout. The Compose configuration is local only. It uses development database credentials and mounts key volumes. Never expose these ports publicly.

## Start and check

The init service runs migrations with administrator access and configures the restricted login before API startup. The runtime shares its network namespace to keep the runtime port private. The worker waits for both services, shares that namespace and polls every five seconds. Stop the worker before replacing the API. Recreate both the worker and runtime when replacing the API.

```powershell
docker compose -p onleash-owner -f compose.yaml -f compose.local.yaml ps
Get-Content -Raw scripts/queue-status.sql | docker compose -p onleash-owner exec -T postgres psql -X -U leash -d leash -v ON_ERROR_STOP=1 -qAt
```

The report runs a read-only snapshot with a five-second statement timeout. Use the intended schema search path with a restricted database login outside Docker. Schedule it externally only after measuring query cost. It scans live and unresolved records.

- The API readiness probe verifies the migration ledger. Runtime and web probes check HTTP responses. The worker heartbeat checks the database ledger from its maintenance loop. An unhealthy Docker container needs investigation. A failed health check alone does not restart it.
- `pending_owner` counts unexpired proposals awaiting approval. `ready` includes expired leases. `deferred` counts work waiting for a retry window. `leased` counts unexpired leases, including an uncertain write waiting for read-back. `needs_review` includes unresolved manual actions and dead webhooks.
- Investigate repeated expired leases, an increasing queue age or any manual review. For the five-minute approval lifetime, start investigating at one minute of outstanding approved work. Action age uses creation time and can include time waiting for the owner.
- If the worker is down, check database health and review worker logs, then run `docker compose -p onleash-owner -f compose.yaml -f compose.local.yaml up -d --no-build --wait worker`. Verify that due work drains. Never reset leases or resubmit an uncertain comment to force progress.

## Execution rules

A connection accepts up to 20 outstanding unexpired requests. A duplicate proposal with the same idempotency key can still retrieve the original request. Return to polling when the limit is reached.

Migration 0009 keeps an attempt history. A worker reserves quota once. Explicit temporary failures before publication may schedule two more dispatch attempts with exponential backoff, jitter and provider delay headers. The action stays running with a future lease deadline and no lease token during that wait. The next worker rechecks the grant, policy, installation and expiry. A pause, revocation or expiry blocks a retry. This limit applies per action. There is no installation-wide rate limiter yet.

An expired dispatch lease with a token, or an uncertain write, permits only read-back. The worker records a receipt when it can verify the result. Otherwise it requires manual review. Check the target issue and operation marker in GitHub before deciding what to do. The current adapter searches the first 100 comments. It cannot guarantee delivery during an outage.

## Release and rollback

Stop existing workers and drain in-flight operations before applying migration 0009. Capture a database backup and separately secure the signing and runtime keys. The local restore rehearsal verifies a temporary copy only. Older builds reject a newer ledger. Prefer a compatible forward fix. Do not downgrade an active queue or replay historical writes from a restored copy.

Docker sets `LEASH_EXTERNAL_WORKER=true` on the API only. The GitHub App key belongs on the worker. The OAuth client secret belongs on the API. Both services still use the local database and signing volume. The [hosted prototype](netlify-deployment.md) uses a different process model. Keep external dispatch disabled until an isolated installation and live recovery rehearsal pass.

## Design references

[pg-boss](https://github.com/timgit/pg-boss) and [Graphile Worker](https://github.com/graphile/worker) informed the PostgreSQL queue design. Onleash keeps the existing action ledger so that authorization, attempts and quota changes commit together. Retry timing follows [GitHub REST guidance](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api). This implementation uses the existing database driver and adds no queue service.
