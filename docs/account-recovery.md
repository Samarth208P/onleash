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

[Migration 0027](../apps/api/migrations/0027_account_recovery.sql) adds session provenance and an append-only decision log. Deploy the full migration ledger and refresh runtime grants before starting compatible services. Never downgrade authentication code to a version that ignores disabled identities. The original identity stays reserved. A suspended claim leaves the account unchanged. Missing or expired sessions fail at authentication before a decision is recorded.

[PostgreSQL tests](../apps/api/test/recovery.test.ts) exercise concurrent recovery, scope, immutable evidence and unchanged memberships. [Chromium](../tests/e2e/passkeys.spec.ts) covers passkey proof, last-method protection and retirement. Provider responses are simulated.
