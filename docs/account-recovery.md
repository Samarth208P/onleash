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

The API requires a matching account ID and explicit confirmation. [Migration 0033](../apps/api/migrations/0033_account_deletion.sql) records the closure time and rejects late membership and agent creation. The service reserves linked methods by digest to prevent reactivation. Those methods cannot currently register another account. Historical subject references can include a wallet address. The [retention policy](retention.md) governs remaining evidence, suppression markers and backups. Final erasure and backup expiry still require verification.

The [passkey journey](../tests/e2e/passkeys.spec.ts) closes a disposable account with a fresh passkey session. The virtual authenticator retains its credential and signs a new challenge. The server rejects the response and creates no session. Account closure cannot remove a credential from the user's device.

The [account fixture](../apps/api/test/accounts.test.ts) also creates an unused connection code. Closure removes the code and leaves the handoff session consumed. These checks establish loss of access. They do not establish when the last backup or suppression marker expires.

## Revocation during issuance

The [platform tests](../apps/api/test/platform.test.ts) and [MCP tests](../apps/api/test/platform-workflows.test.ts) hold a connection revocation open in PostgreSQL and attempt issuance on another connection. When the revocation commits, owner tokens, handoff exchanges, pairing codes and MCP exchanges are denied. The MCP exchange consumes the one-use code on denial. Concurrent exchanges of a valid pairing code issue exactly one token. These checks concern issuance. Resource requests still have to check grant status independently.

## Closure and replay checks

On 22 December 2026 the disposable [closure test](../apps/api/test/accounts.test.ts) verified that a portable profile excludes credentials, last-owner deletion fails and two concurrent deletion requests close the account once. Closure removes available wallet login, linking, passkey enrollment and agent registration challenges associated with the account. An unrelated account keeps its pending link. An in-flight wallet challenge cannot create a session after closure even when its row is locked. Expiry removes that row later.

The test also verified that the login map holds only provider-specific digests in place of both former identifiers. Removing these markers would permit re-registration while historical agent ownership and grant references still exist. Keep them under the [suppression review policy](retention.md#exceptions-and-restoration). Account closure is an access decision. Recurring marker review, eventual evidence erasure and backup expiry remain under SEC-010.
