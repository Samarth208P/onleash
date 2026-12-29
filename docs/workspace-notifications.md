# Workspace limit notifications

A personal workspace owner can choose an external alert for the daily execution limit, the daily comment limit, or both. The initial state is off. Admins, members and integration keys cannot change subscriptions. Receiving a notification confers no access.

## Subscribe or unsubscribe

Open the organization through your personal owner account. Under **Workspace usage**, open **External notifications**. Confirm the displayed hostname belongs to the agreed receiver before subscribing. An operator configures the exact destination privately. If the destination is unfamiliar, leave alerts off.

Choose **Unsubscribe** to remove one preference and any queued delivery. An HTTPS request already sent cannot be recalled. Transferring ownership or archiving the workspace clears its subscriptions. A new owner must opt in separately. Closing the browser does not unsubscribe.

## Private setup

1. Apply [migration 0044](../apps/api/migrations/0044_notifications.sql) and the appropriate role grants. Use a separate worker or scheduled drain. The combined local API does not deliver these notifications.
2. Obtain approval for a dedicated receiver and its retention settings. In the worker's private environment, set `ONLEASH_NOTIFICATION_WEBHOOKS` to a JSON object mapping each lowercase workspace UUID to its dedicated secret HTTPS endpoint. Use public DNS and port 443. Keep URLs out of Git, build output, browser settings and command arguments.
3. In a private worker shell, run `node apps/api/dist/cli.js notification-targets`. This only computes routing metadata. Set the API's `ONLEASH_NOTIFICATION_TARGETS` to that output. Treat workspace IDs and digests as private. Never copy the worker's URL map to the API.
4. Restart the respective services. A configured route alone authorizes no messages. The owner must select each topic. Only future quota crossings qualify. Enabling a subscription after reaching a limit does not generate a retrospective alert.
5. To retire or rotate a destination, stop the old worker route first, including other replicas. Remove old preferences before reusing a URL. Update the API metadata and worker settings together. A changed URL cannot use consent recorded for a different digest. Removing only the API setting does not stop an old worker.

## Receiver behavior

The [worker](../apps/api/src/notifications.ts) sends a JSON POST with `event` equal to `daily_limit_reached` and `limit` equal to `executions` or `comments`. The opaque `Leash-Delivery-Id` header identifies retries. Deduplicate by that header before applying effects. Return a 2xx status after durable acceptance. Redirects are refused. No account, agent, workspace identifier, repository, prompt or action body appears in the payload.

The quota reservation queues the alert atomically. The worker checks the reviewed destination, active preference, suspension and dispatch stops before delivery. It permits four attempts with one, two and four minute delays between attempts. The UTC quota reset ends eligibility. A final comment can exhaust both limits and produce two different alerts. These counts measure quota consumption regardless of eventual execution outcome.

Before launch, review owner isolation, redaction, duplicate delivery, destination changes, transfer and unsubscribe during retries with a disposable receiver. No delivery rehearsal has been performed.
