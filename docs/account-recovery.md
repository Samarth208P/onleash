# Recover access after losing a sign-in method

## Before losing access

Under **Sign-in and recovery**, link a second sign-in method or enroll a passkey. Verify that you can use it to sign in to the same account. Keep it independent of the device you might lose.

## Disable a lost GitHub or wallet sign-in

1. Sign in with a different enrolled method. If you just linked it, sign out and sign back in with it.
2. Open **Sign-in and recovery** within five minutes. Check the provider ID or wallet address and choose the lost sign-in. Confirm only if you intend to disable it permanently.
3. Sign back in with the remaining method. Verify the disabled label, review sessions and check agent grants. Revoke any unwanted connections separately.

If a passkey is lost, use the passkey removal control and end other sessions. A disabled provider cannot serve as the last remaining sign-in. If no proof remains, the owner cannot recover through this flow. A workspace administrator, email match or support message cannot substitute for proof.

Disabling a method ends all owner sessions and dependent workspace sessions. Agent credentials, integration keys and external wallet or GitHub access have separate lifetimes. This operation does not recover a wallet key, reverse transactions or remove GitHub App installations. An external provider suspension is not automatically relayed to active sessions. Use the remaining method to disable the lost login.

## Implementation and verification

The authenticated `POST /v1/platform/auth/recovery` accepts `lost` (wallet or github) and the `expected_account` UUID shown by the current session. The UUID guards against switching accounts between display and confirmation. Authority comes from a fresh personal session with its original method still enrolled. A linking session, pre-migration session or removed passkey cannot supply proof.

[Migration 0027](../apps/api/migrations/0027_account_recovery.sql) adds session provenance and a decision log. [Recovery maintenance](retention.md#recovery-claims) can expire refused claims after 30 days under migration 0036. Disabled identity records remain protected. Deploy the full migration ledger and refresh runtime grants before starting compatible services. Never downgrade authentication code to a version that ignores disabled identities. The original identity stays reserved. A suspended claim leaves the account unchanged. Missing or expired sessions fail at authentication before a decision is recorded.

[PostgreSQL tests](../apps/api/test/recovery.test.ts) exercise concurrent recovery, scope, immutable evidence and unchanged memberships. [Chromium](../tests/e2e/passkeys.spec.ts) covers passkey proof, last-method protection and retirement. Provider responses are simulated.

## Export and delete an account

Open Settings and choose **Download account profile** within five minutes of signing in. The JSON contains linked identities, workspace roles and agent profiles. Use the separate evidence exports for activity. Save anything you need before deletion.

Transfer ownership or archive each workspace where you are the only owner. Sign in again with an enrolled method, choose **Delete account** and confirm. Deletion signs you out everywhere, removes memberships and passkeys, disables your agents, clears their profile fields and revokes their connections. Pending approvals and queued jobs are cancelled. Already dispatched operations may finish. Shared workspaces, public posts and audit evidence can remain.

The API requires a matching account ID and explicit confirmation. [Migration 0033](../apps/api/migrations/0033_account_deletion.sql) records the closure time and rejects late membership and agent creation. The service reserves linked methods by digest to prevent reactivation. Registration stays blocked unless an operator approves a specific method after a documented review. Historical subject references can include a wallet address. The [retention policy](retention.md) governs remaining evidence, suppression markers and backups. Final erasure and backup expiry still require verification.

The [passkey journey](../tests/e2e/passkeys.spec.ts) closes a disposable account with a fresh passkey session. The virtual authenticator retains its credential and signs a new challenge. The server rejects the response and creates no session. Account closure cannot remove a credential from the user's device.

The [account fixture](../apps/api/test/accounts.test.ts) also creates an unused connection code. Closure removes the code and leaves the handoff session consumed. These checks establish loss of access. They do not establish when the last backup or suppression marker expires.

## Revocation during issuance

The [platform tests](../apps/api/test/platform.test.ts) and [MCP tests](../apps/api/test/platform-workflows.test.ts) hold a connection revocation open in PostgreSQL and attempt issuance on another connection. When the revocation commits, owner tokens, handoff exchanges, pairing codes and MCP exchanges are denied. The MCP exchange consumes the one-use code on denial. Concurrent exchanges of a valid pairing code issue exactly one token. These checks concern issuance. Resource requests still have to check grant status independently.

## Closure and replay checks

Account closure immediately retires agent keys and cancels queued or running research. It clears worker leases so a late result cannot be recorded. If a worker holds a job lock, closure rolls back and you can retry. External writes already dispatched still need reconciliation.

On 22 December 2026 the disposable [closure test](../apps/api/test/accounts.test.ts) verified that a portable profile excludes credentials, last-owner deletion fails and two concurrent deletion requests close the account once. Closure removes available wallet login, linking, passkey enrollment and agent registration challenges associated with the account. An unrelated account keeps its pending link. An in-flight wallet challenge cannot create a session after closure even when its row is locked. Expiry removes that row later.

The test also verified that the login map holds only provider-specific digests in place of both former identifiers. Never delete markers manually. Historical agent ownership and grant references can outlive closure. Follow the [account suppression review procedure](retention.md#account-suppression-review). Account closure is an access decision. Recurring marker review, eventual evidence erasure and backup expiry remain under SEC-010.

## Reviewed registration after deletion

Verify control of the requested sign-in method independently. Check the closed account, any provider restrictions and pending recovery disputes. Refuse unresolved claims and disabled methods. Record the evidence, decision, reviewer, date, closed account and provider in a private case before proceeding. Use a unique case number with one to twelve digits and no leading zero.

With migration 0043 installed, use the maintenance role for the intended DATABASE_URL and DATABASE_SCHEMA. Replace CLOSED_ACCOUNT_UUID and CASE-123 with the reviewed values. Choose either github or wallet per case.

```sh
node apps/api/dist/cli.js release-registration CLOSED_ACCOUNT_UUID github CASE-123 --reviewed
```

The [command](../apps/api/src/registration-review.ts) moves only the eligible method's hold into the review ledger. If it refuses a request, check the case and ledger before taking further action. Never override a suspension. Start sign-in again after approval. Earlier challenges cannot be used. Registration restrictions still apply. The new account receives no former agents, grants or memberships. The old account remains closed. Another deletion requires a new review.

## Browser recovery after suspension

If GitHub sign-in fails, choose **Use passkey** or **Already use a wallet?** and authenticate with a method enrolled on the same account. Open Settings and review **Sign-in and recovery**. A disabled GitHub login stays disabled. Check other sessions and agent grants. A new wallet or passkey cannot prove ownership of the original account.

The required [Chromium journey](../tests/e2e/owner.spec.ts) links a simulated GitHub identity, applies a confirmed suspension in a disposable database and attempts a fresh OAuth sign-in. It checks that no owner session survives, that the failure message does not disclose account status and that a signed wallet challenge returns the original account. The incident identifier stays out of the page. This checks the application after operator confirmation. A real case still requires independent provider evidence.

On 25 December 2026, axe-core 4.14.1 flagged white text on the pale sign-in alert at 1.1:1. The alert now uses the theme foreground. Chromium measured 18.1:1 in light mode and 12.0:1 in dark mode. The required recovery journey checks for a minimum of 4.5:1 in each theme.

The follow-up scan used WCAG A and AA rules through 2.2 at 360 and 1280 pixels in light and dark mode. It covered failed, unavailable and cancelled sign-in, help, signed-out workspaces, the demo and home. No automated violations were reported across those 28 combinations. The [owner audit](owner-accessibility.md) records the subsequent heading and theme measurements, illustration review and screen-reader trial.

## Confirmed provider suspension

An operator can retire a GitHub sign-in after independently confirming loss with the provider. This is a permanent sign-in restriction. A support message, a username, an outage or a repository installation change is insufficient. The [GitHub App authorization event](https://docs.github.com/en/webhooks/webhook-events-and-payloads#github_app_authorization) concerns the app whose authorization was revoked. The repository app cannot attest to loss of the separate owner OAuth login.

1. In a private incident record, verify the stable numeric GitHub user ID, the matching Onleash account UUID and the source of the provider confirmation. Assign a unique opaque case UUID. Stop if the association is uncertain.
2. Verify the intended database and schema independently. Use the maintenance role in a private administrative shell. The command checks the configured schema and all migration checksums against the running build before starting a suspension. If the check fails, stop and reconcile the deployment revision with the ledger. Keep secrets and evidence out of command arguments. From the repository root run the following with the three identifiers.

   ```sh
   node apps/api/dist/cli.js suspend-github ACCOUNT_UUID GITHUB_NUMERIC_ID CASE_UUID --provider-confirmed
   ```

3. A new record ends all owner sessions and their derived sessions. Repeating the same account, GitHub ID and case UUID returns `changed: false` and leaves subsequent recovery sessions intact. A different case for that account or a case already assigned elsewhere returns `Suspension case conflict`. Stop and reconcile the private incident record before proceeding. Review agent grants separately.
4. The owner can sign in with a previously enrolled wallet or passkey. Verify the disabled method in Settings. There is no administrative login bypass if no alternate proof remains.

The [migration](../apps/api/migrations/0037_provider_suspension.sql) stores an immutable restriction, operator name, time and case reference. No provider response is stored. [Tests](../apps/api/test/recovery.test.ts) simulate the provider and use a real disposable database. They cover wrong-account rejection, duplicate confirmation, derived session termination, alternate recovery and last-passkey protection. The operator must verify provider evidence outside the application.

## Sign-in limits

Wallet, GitHub and passkey flows share two PostgreSQL counters per client address, each allowing 60 requests per calendar minute. Starts and finishes count separately. Failed proofs spend the finish allowance. Wallet challenges also allow ten starts per source and wallet combination. Source keys use hashes. These limits supplement the API-wide request limit.

A verified account can create ten sessions per minute across its sign-in methods, including registration and linking. This counter commits with the session. Invalid proofs cannot exhaust another account's session allowance. On HTTP 429 wait one minute and start a fresh flow because a single-use challenge may already be consumed.

Before rollout, confirm that deployed ingress supplies distinct trusted client addresses and ignores spoofed forwarding headers. Exercise two synthetic workspaces from separate sources. Exhaust one source, confirm the other can still authenticate and access its workspace, then repeat with the account limit. Users sharing a network address share the source allowance.

### Vercel web and API rate limits

The API normally uses its immediate peer. A server action makes the web server that peer, so multiple visitors can share one allowance. The optional [source relay](../packages/shared/src/ingress.ts) preserves separate allowances across the two projects. It is disabled by default. Leave it off on local, Netlify and other non-Vercel deployments.

For an approved isolated trial, use separate web and API projects directly behind Vercel. Verify the [Vercel request headers](https://vercel.com/docs/headers/request-headers#x-vercel-forwarded-for) at both entry points before relying on them. An upstream proxy may obscure the original client. Both projects must have the platform-provided VERCEL flag set to 1. Give only their server functions the same dedicated LEASH_WEB_INGRESS_SECRET, generated from 32 random bytes encoded as 64 lowercase hex characters. Use a different secret per environment. Keep it out of public variables, worker settings, deployment logs and client responses.

The web server accepts one IP address from x-vercel-forwarded-for and sends a keyed identifier with a 30-second proof bound to the method and route path. It ignores incoming relay proofs. A missing or malformed edge address stops the web call when enabled. The API uses a verified identifier for the process-wide request limit and PostgreSQL sign-in counters. For a missing or invalid proof it uses its own edge address, falling back to the connection peer. A key mismatch can therefore pool web traffic again. No proof grants account or workspace access.

During rollout, verify an authenticated request from each synthetic workspace through the web service, then repeat directly through the API. Confirm one source shares its budget across both paths. Check cancellation, expiry and unrelated access after HTTP 429. Record counts and outcomes only. Never log a proof or address. If the scopes, keys or headers disagree, stop the trial and remove the setting from both projects together. Rotation changes the source identifiers and resets their effective allowances. Account counters remain independent of this key.
