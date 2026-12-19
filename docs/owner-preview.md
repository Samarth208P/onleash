# Owner platform preview

Use Docker Desktop with Linux containers. Run these commands from the checkout containing this file. Ports 3000, 3002 and 5432 bind to loopback. The Compose project has its own PostgreSQL 17 volume. The one-shot init service applies migrations to this database only. The API and worker use a restricted database login. A separate worker starts after the API and managed runtime are healthy. See [worker operations](worker-operations.md) for checks and recovery.

```sh
node scripts/local-up.mjs --build
```

Add `--github` when restarting an existing private GitHub fixture. The helper uses the project's configured volumes, stops the worker and runtime before replacing their API network, and checks service health. The five long-running services restart with Docker unless explicitly stopped. The initializer runs during Compose startup. If a service is unhealthy after a Docker restart, rerun the helper with the same fixture option.

Migration 0012 allows one user to own up to three organizations. Reopen any workspace session created before the upgrade. Migration 0017 requires a verified workspace binding for GitHub actions.

Migration 0013 adds [team management](connected-workflows.md#invite-a-teammate). Open **Developer tools → Your organizations** to find your account ID or manage a team. A recipient needs a signed-in account. Invitation links are shared manually.

1. Visit [the guided demo](http://localhost:3000/demo). Try editing the comment, reviewing it and revoking access. Reloading restarts the sample. No GitHub writes occur.
2. Open [the platform](http://localhost:3000/platform) using localhost consistently. Use GitHub when configured, or expand **Already use a wallet?** for an existing wallet. Add a passkey under Settings within five minutes of sign-in. Removing a passkey leaves the original provider available.
3. Register an external Ed25519 public key with a runtime signature or create a managed research agent. Its private signing material is derived from a seed in a dedicated Docker volume. Never reuse these development keys for a hosted deployment.
4. Open **Agents** and choose **View profile and results** to see metrics, signing keys and access history. Managed key rotation changes the endpoint and revokes existing connections. Review the impact before confirming and reconnect only the apps you still use. A pause affects future access. Resume restores eligibility under current grants. External key rotation requires both signatures, revokes all connections for the agent and requires new consent. Keep the old key until the change succeeds. Under **Results**, select 7 days, 30 days or a custom UTC range and export up to 20,000 decisions per file as CSV or JSON. For larger periods, select and download each numbered file. If the export quota is reached during a download, the browser waits about a minute and retries that page once. You can cancel the wait. The download checks both decision totals before saving. The separate all-dates history downloads only the rows you have loaded.
5. Use **Approvals** to review the exact proposed comment. **Activity** lists outcomes and available receipts. While viewing outcomes, the inbox checks unfinished writes, including unknown outcomes, in groups of 20 every five seconds while visible. It stops after twelve checks or one full pass, whichever takes longer. Use **Refresh inbox** for later results. An unknown outcome needs investigation before retrying.
6. To stop the stack while retaining volumes, run `docker compose -p onleash-owner -f compose.yaml -f compose.local.yaml stop`.

See the [local operations guide](local-operations.md) for backup verification, agent key rotation, audit history, health checks and private GitHub fixture setup.

## Optional integrations

The root .env is ignored. Set GITHUB_LOGIN_CLIENT_ID and GITHUB_LOGIN_CLIENT_SECRET for a GitHub OAuth application registered with callback `http://localhost:3000/auth/github/callback`. Recreate the API after changing its environment. GitHub login does not grant repository access. Existing wallet users should sign in first and link GitHub from Settings to preserve ownership.

GitHub actions default to disabled. Follow [installation binding](../apps/api/src/services/actions/README.md) and [assistant pairing](../examples/integrations/README.md). Each workspace can have one active installation. Workspace owners and admins can verify a selected installation and consent to one repository. Live validation remains open. Use a test repository. Grant only required operations. An organization key belongs only on the receiving server. The local assistant receives a scoped credential. After revocation, already published comments remain on GitHub.

## Local verification

After installing the workspace dependencies and Playwright Chromium, run `node apps/web/test/docker-owner.mjs` against the running stack. This creates a disposable local owner and managed agent, verifies the passkey with a virtual authenticator, tests pause and resume across a reload and emergency pause, removes the credential and signs out. Run `node scripts/docker-restore-check.mjs` with no concurrent writes. It encrypts a temporary in-memory dump, restores into a newly named local database, compares migration checksums and core counts, then drops only the drill database. This does not create a retained backup or include key volumes.

## Progress against the execution plan

The following checks remain before calling each part complete. A passing local browser check only covers the local installation.

| Phase | Available locally | Remaining acceptance work |
| --- | --- | --- |
| 0 · Baseline | Docker stack, migrations, restricted database role and health checks | Keep hosted callbacks, database and worker rehearsal on hold until deployment is requested. |
| 1 · Experience | Guided demo, mobile navigation, light-only interface, focused owner views | Observe five owners connecting an agent, reviewing a proposal and finding its receipt without coaching. Record where they hesitate. |
| 2 · Accounts | GitHub, passkeys and optional wallet access | Rehearse recovery and migration with existing grants, history and agent identities. Verify that losing one factor cannot bypass proof of ownership. |
| 3 · Agents | Pairing instructions, profiles, rotation, pause controls and access history | Verify an old receipt after external key rotation in a separate client. Test reconnecting after rotation with a fresh grant. |
| 4 · Approvals | Pending requests, one-time decisions and outcome updates | Verify concurrent decisions, expiry and pause before dispatch across separate browsers. Editing a sample creates a new request only in the demo. |
| 5 · GitHub | Local fixture for scoped repository access, rejection and revocation | With explicit permission, approve a comment in the fixture, match its returned ID and body, then simulate response loss and confirm reconciliation without a duplicate. |
| 6 · Evidence | Full-period and loaded-row CSV and JSON exports, verified across pages and connections in PostgreSQL | Add versioned evaluation tasks and measure browser memory use for large exports. |
| 7 · Integrations | Local adapters and example receiver | Have an independent developer verify a receipt and denial after revocation. Validate signed webhook delivery and document SDK distribution. |
| 8 · Beta | Local restore drill and operational checks | Review accessibility, retention, deletion, support and isolation. Rehearse hosted recovery and rollback before opening registration. |

The later testnet and financial releases remain separate and outside this local preview.

## Release status

This preview has no hosted credentials or live payment authority. Before public use, complete the [hosting rehearsal](netlify-deployment.md), verify live OAuth and installation binding, test with an independent receiving app and five owners, and measure service consumption. The local restore drill is separate from the required hosted backup and recovery plan. Hosted provider quotas, privacy and deletion, independently reviewed financial controls and public launch are separate release decisions.
