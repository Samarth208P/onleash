# Dependency and migration review

Use the [owner preview](owner-preview.md) for local setup. The [Vercel demo](vercel-deployment.md) is historical and the [Netlify prototype](netlify-deployment.md) remains unqualified. Record the revision, reviewers, rollback owner and sanitized results in the [candidate checklist](RELEASE-CHECKLIST.md).

## Dependency changes

The release maintainer reviews dependency advisories, pinned tools, image digests, lockfile changes and outstanding exceptions every Monday and before each release. Triage a newly reported high or critical advisory the same day. Assign the affected package maintainer to document exposure, remediation and a due date. Another maintainer reviews the change before merge.

- Inspect direct and transitive versions, new install scripts, patches, runtime compatibility and permissions. Keep unrelated upgrades separate.
- On a clean checkout use the pinned toolchain and frozen install. Run both CI audit commands (`pnpm audit --prod --audit-level high` and `pnpm audit --audit-level high`), then `pnpm check`, database-backed tests, build, smoke and affected browser or contract checks. Record failures and skips.
- For a deferred update, record the package, versions, advisory, reachable paths, mitigation, accountable owner, independent approver and UTC expiry in a tracked issue. Expire exceptions after at most 14 days or when a fix becomes available, whichever comes first. Reassess at each review. An expired exception blocks release. No automatic renewal or waiver of CI failures or mandatory release gates.

Run `node --test scripts/release-guards.test.mjs` and `node scripts/check-release.mjs` before release. CI runs both before package installation. The guard checks tracked text for recognizable GitHub tokens, private key blocks and long literal credential assignments. It reports file paths and categories. It does not scan history, binary content, untracked files or hosted settings. Revoke any exposed credentials and review their use before removing the material.

Mirror deferred updates in the [exception register](dependency-exceptions.json). Each entry needs package, versions, advisory, exposure, mitigation, owner, approver, a positive issue number, approved and expires timestamps in UTC (such as `2026-12-19T00:00:00Z`), and a boolean fixAvailable. A reviewer checks for a fix at each review and updates that flag. A missing or expired review, identical reviewer and owner, or an available fix fails the guard. The register never suppresses either advisory scan.

## Database changes

The API maintainer reviews each migration with a second reviewer before merge. The release maintainer owns rollback and names the individual on duty and a backup before deployment.

1. Read `migrationFiles` in the [candidate database module](../apps/api/src/database.ts). This checkout includes 0001 through 0036, including workspace bindings and setup. Apply the exact ordered list and checksums shipped with both API and worker. Never edit or renumber an applied file. Review locks, expected duration, backfill counts, ownership boundaries, local grants, hosted grants and row policies.
2. Use disposable PostgreSQL 17. Test empty installation, repeat migration, upgrade from the deployed ledger with representative records, failed migration recovery, restricted-role privileges and rejection of a mismatched build. Run the [tenant rehearsal](tenant-isolation.md) and repeat against the actual release predecessor if different. Compare owner memberships, grants, jobs, receipts and pending deliveries. Test the compatible rollback artifact with dispatch off.
3. Before changing a shared database, verify a restore on an isolated copy, preserve key custody, drain writers and stop workers. Apply migrations with the administrator login. Reapply the deployment's restricted grants and hosted hardening where applicable. Check ledger, row counts, permissions, API readiness and worker health before resuming dispatch.
4. On mismatch, failed readiness or unexpected data changes, the rollback owner keeps writers stopped and records the last verified step. Use a tested API and worker pair matching the installed ledger or ship a forward fix. Reconcile uncertain provider writes before resuming. Never truncate the ledger, replay external writes from a backup or assume an older binary can read a newer schema.

## Wallet connector review on 22 December 2026

The frozen [lockfile](../pnpm-lock.yaml) contains seven deprecations in the web wallet chain. The installed RainbowKit 2.2.11 manifest requires Wagmi ^2.9.0 and Viem 2.x. The [web package](../apps/web/package.json) selects Wagmi 2.19.5 with @wagmi/connectors 6.2.0. The following paths were traced from that connector using pnpm why.

| Deprecated package | Path from the connector |
| --- | --- |
| @metamask/sdk 0.33.1 | Direct |
| @metamask/sdk-analytics 0.0.5 | MetaMask SDK, also through its communication layer |
| @metamask/sdk-communication-layer 0.33.1 | MetaMask SDK |
| @metamask/sdk-install-modal-web 0.32.1 | MetaMask SDK |
| @paulmillr/qr 0.2.1 | MetaMask SDK and its install modal |
| @safe-global/safe-gateway-typescript-sdk 3.23.1 | Safe Apps SDK 9.1.0, also through WalletConnect Ethereum Provider 2.26.2 and Reown AppKit |
| axios-retry 4.5.0 | Base Account 2.4.0 through Coinbase CDP SDK 1.64.0, also through Reown AppKit |

Upgrade the connector and its consumers together in an isolated branch. Select a compatible RainbowKit and Wagmi peer range first. Check that the selected connectors migrate the legacy MetaMask SDK family to MetaMask Connect and replace the QR dependency. Trace both direct and Reown paths for Safe and Base after updating their parent SDKs. Regenerate the lockfile, repeat the dependency trace and audits, and check the resulting peer graph before accepting an upgrade. An override that bypasses the parent SDK can change the runtime API.

The [Chromium archive journey](../tests/e2e/owner.spec.ts) passed on the current dependency set with disposable PostgreSQL. Its [injected wallet](../apps/web/test/owner-wallet.mjs) declines the first signature, retries, signs with a disposable key and reaches the owner dashboard. Repeat those checks on any proposed upgrade, plus WalletConnect mobile pairing, rejection, retry and reconnect on physical devices under AUTH-009. The current review leaves all seven notices visible.
