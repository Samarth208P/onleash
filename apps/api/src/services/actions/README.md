# GitHub action review

Set ONLEASH_ACTIONS_ENABLED=true and ONLEASH_GITHUB_APP_ID on the API and worker. Set ONLEASH_GITHUB_PRIVATE_KEY on the worker. Use a separate GitHub App with only selected repositories and Issues access.

Migration 0017 starts with no active bindings. Legacy environment IDs are ignored. Stop dispatch before upgrade and review any outstanding actions. Use the [verified local fixture](../../../../../docs/local-operations.md) for testing. Keep hosted dispatch disabled pending installation control verification.

### Workspace installation and consent

Apply the entire bundled ledger and matching grants before restarting services. Migration 0021 revokes unscoped preview bindings because they lack a stable repository ID. Drain dispatch before upgrade, inspect uncertain writes and reconnect through consent or the verified local fixture. No automatic backfill infers repository permissions.

Set ONLEASH_GITHUB_APP_SLUG and ONLEASH_GITHUB_APP_ID on the API. Use the GitHub App setup URL `/platform/github/callback` and OAuth callback `/platform/github/verify` on the same web origin used to sign in. The setup URL runs first. Keep automatic authorization during installation off for this workflow. Sign-in and the standalone Docker fixture have separate callbacks.

- Set ONLEASH_GITHUB_WEB_ORIGIN to that exact origin on the API and web server. Configure ONLEASH_GITHUB_CLIENT_ID and ONLEASH_GITHUB_CLIENT_SECRET for the installation app on the API only. Leaving all three empty stops setup at pending verification. Keep ONLEASH_ACTIONS_ENABLED=false during setup tests.
- An owner or admin opens **Manage team** and selects **Continue to GitHub**. Setup expires after ten minutes. The API verifies a one-time authorization code with PKCE, checks the app and selected installation, and requires the personal owner or an active organization admin. Organization verification needs Members read permission. The inventory is limited to 1,000 installations and 1,000 repositories. An incomplete inventory fails verification.
- Select one repository. Metadata access is required. Issue reads and separately approved comments are opt-in. Comments require issue access, app Issues write and user push or admin rights. Changing permissions requires new consent. The API stores the actor, GitHub IDs, repository name and granted operations. Temporary inventories expire and are pruned after the one-hour grace period.
- Configure a unique ONLEASH_GITHUB_WEBHOOK_SECRET of at least 32 characters on the API. Use JSON deliveries to `/v1/platform/github/webhook` on the public API origin for installation, installation repositories and repository events. The API validates the raw body signature, deduplicates payloads and revokes affected bindings. Monitor failed deliveries, including payloads above the 2 MiB limit. Reauthorize after suspension, permission changes, repository removal, transfer, rename or archival. Restoring a repository never reactivates the old binding.

Keep hosted dispatch disabled until independent live checks pass.

### Execution

The connection determines the workspace and pins one installation binding at creation. Its repository, workspace, binding ID and configured app must still match at pairing, exchange and dispatch. See [multiple GitHub installations](../../../../../docs/connected-workflows.md#multiple-github-installations) for the optional three-slot preview. Keep the API and worker settings identical. Each proposal digest includes the app, installation, binding UUID and repository ID. Reinstallation requires a new binding, a fresh event invitation, a new connection and new proposals. Old proposals cannot dispatch, and uncertain writes with obsolete bindings require manual review.

Docker Compose passes the private key to the worker only. Check the [worker runbook](../../../../../docs/worker-operations.md) before enabling dispatch.

The API checks exact repository and operation permissions. Comment approval expires within five minutes. The worker reserves quota and a lease together and rechecks the grant before publication. A hidden operation marker follows the approved Markdown. After a lost response or abandoned lease, a worker looks for the exact marked body, issue and app across up to ten pages of 100 comments within the request deadline, then reads the comment back. Inconclusive results require manual review. Never submit a replacement until an owner checks GitHub.

The [integration guide](../../../../../examples/integrations/README.md) covers the local MCP pairing code, organization PKCE flow and a read and revoke example.
