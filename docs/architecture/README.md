# Owner platform architecture

Start the [Docker preview](../owner-preview.md) to run the web app, API, local worker, managed runtime and PostgreSQL. The [demo](../../apps/web/src/app/demo/) keeps its sample state in the browser.

The [threat model](threat-model.md) maps each workflow to its protected data, authorization checks and remaining release risks.

## From sign-in to receipt

1. [Accounts](../../apps/api/src/accounts.ts) associate provider identities with owners. [Passkeys](../../apps/api/src/passkeys.ts) provide another sign-in method. Signing in does not authorize repository access.
2. The [workspace](../../apps/web/src/app/platform/workspace.tsx) loads [agent views](../../apps/web/src/features/agents/). The [agent service](../../apps/api/src/services/agents/) checks ownership before returning profile data. A connection grants access to one resource under a policy.
3. A receiving server exchanges consent using PKCE. A local assistant can exchange a short-lived pairing code for a connection token. Follow the [examples](../../examples/integrations/) and [OpenAPI contract](../actions.openapi.yaml). Keep organization keys on the server.
4. The [action service](../../apps/api/src/services/actions/) binds the intended operation, installation, policy, credential and expiry to a digest. Reads can proceed under a grant. A comment waits for approval of that exact digest. The worker checks access again before execution.
5. PostgreSQL records attempts and receipts. A timeout can leave an unknown outcome. Check the original request before retrying. Revoking future access cannot undo an external write.

## Boundaries and release checks

- Migrations [0005 through 0016](../../apps/api/migrations/) cover accounts, profiles, actions, passkeys, retry history, the decision-history index, memberships, invitations, team history, revocation, transfers, archival and [tenant boundaries](../tenant-isolation.md). The [restore drill](../../scripts/docker-restore-check.mjs) checks a disposable copy of the local database. It excludes key volumes.
- The GitHub adapter supports one active installation per workspace through migration 0017. The [SDK](../../packages/sdk/) and [stdio bridge](../../packages/mcp/) are workspace packages. [A2A discovery](../../packages/a2a/) reports declared capabilities. It gives no proof of control.
- The [hosting rehearsal](../netlify-deployment.md) requires live credentials and measured usage before launch. The [chain integration](../chain-integration.md) is separate. No payment authority is granted by this workflow.
