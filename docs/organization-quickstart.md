# Connect your organization to Leash

This is an owner preview. Check [limits and support](support.md) and the [API reference](api-contract.md) before integrating. Use synthetic data. A hosted deployment can lag the current build.

Leash hosts agent consent and authorization. Your application enforces each decision before returning protected data or performing work. You do not need to deploy Leash or run a database to integrate with the hosted service.

## Independent local trial

Use a fresh checkout on your own computer with Node 22.16 or later in the Node 22 line, pnpm 11.9.0 and a disposable PostgreSQL 17 database. The commands below use Docker with Linux containers. Allow ports 3001, 3290, 3292, 3293 and the database port on loopback. Start with no Onleash shell settings or private environment files. Use only synthetic data. No hosted account or provider credentials are needed.

**Without Docker**, skip the Compose commands and use your own disposable PostgreSQL 17 instance. Give the trial role permission to create schemas in the test database. Substitute its URL for the example below, using `127.0.0.1` with no query string or fragment. Stop the disposable instance when finished.

```sh
git clone https://github.com/Samarth208P/onleash.git
cd onleash
git rev-parse HEAD
pnpm install --frozen-lockfile
pnpm build:packages
pnpm --filter @leash/api build
pnpm --filter @leash/web build
pnpm exec playwright install chromium
docker compose -p onleash-trial up -d --wait postgres
```

Save the revision printed above. Run the following in the same terminal. The database URL is for the disposable Compose service only. Never use a tunnel or a shared database.

PowerShell

```powershell
$env:TEST_DATABASE_URL='postgres://leash:leash_local_only@127.0.0.1:5432/leash'
pnpm trial:integration
```

macOS or Linux

```sh
TEST_DATABASE_URL=postgres://leash:leash_local_only@127.0.0.1:5432/leash pnpm trial:integration
```

Wait for **Trial ready**. The trial opens Chromium with a temporary signed-in owner and a managed agent named **Trial researcher**. Use that window throughout. Start at **Workspaces** in step 1 below. Use the website integration in step 3. Create an empty `.env` in the checkout root and copy only the generated settings into it. In a second terminal at the checkout root run `pnpm dev:portal`. You can skip the repeated install and package build. Open the connection page in a new tab in the trial window.

The trial lasts 50 minutes. After step 4, stop the portal with Ctrl+C and close all trial tabs. Wait for the first terminal to report `verified_connections` and finish removing the private schema. A positive count means the same connection and resource had an allowed read before revocation and an inactive denial afterwards. Remove the trial-only `.env` and run `docker compose -p onleash-trial down` to stop the trial database. This leaves its Docker volume in place.

Report the revision, elapsed time, whether you completed the work without private help, the first unclear instruction, the read result before and after revocation and the final count. Include any failure even if you recovered. Leave out credentials, logs, screenshots and private identifiers.

## 1. Open your workspace

Open [organization setup](https://onleash-candidate-web.vercel.app/platform/organizations) for the public preview. Choose **Workspaces** after signing in. Create the workspace within five minutes of signing in. Keep the workspace, API and integration key in the same environment. If your agents already belong to a wallet account, sign in with that wallet and link GitHub from Settings before using GitHub sign-in.

Under **Your organizations**, enter a name and choose **Create organization**. You can own up to three active workspaces. Choose **Reveal integration key**, store the one-time key privately and select **Saved securely**. Choose **Open** next to the new organization. GitHub execution requires a verified installation and repository consent. See [connected workflows](connected-workflows.md) for deployment differences and [ownership and settings](connected-workflows.md#transfer-ownership-or-change-workspace-settings) before a handoff or archive.

Save the organization key on your server. The dashboard exchanges it for a one-hour session. Signing out invalidates that session. If you lose the key, rotate it in the owner workspace and update the receiving server. Rotation invalidates the old key and existing organization sessions.

For administrators provisioning a separate organization with the service SQL role from the private root `.env`, the alternative command is below. Skip it if you created a workspace above.

```powershell
pnpm --filter @leash/api organization:create "Your organization"
```

Save the emitted key in a password manager and deliver it privately. This command creates a new organization, so do not rerun it to look up an existing one.

## 2. Publish the access rules

1. Choose **Create event**, enter a name and rules, and keep **Read a protected event resource** selected. The default role is `Researcher`, with action `tasks:read`, resource `demo:research` and a maximum of 20 authorized calls.
2. Set **Access ends** to a future time. For the local receiving portal, enter `http://127.0.0.1:3001/connect/callback` in **Integration callback URL**. For a deployed portal, enter `https://YOUR-APP/connect/callback`. Omit query strings and fragments.
3. Check the exact callback before choosing **Publish event rules**. Use the same portal hostname throughout. A browser that starts on `127.0.0.1` will not send its pending connection cookie to `localhost`.

Publishing creates immutable rules. Owners approve those exact rules. Changing permissions, resource or callback requires a new event and new consent.

## 3. Choose how people connect

**Invitation** — Copy the event's hosted invitation. After the owner chooses an agent and approves, open **Agents → Manage access** on that connection. Under **Workspace and connection IDs**, copy **Connection** for `connection_id`. Under **Runtime credential**, choose **Issue credential** for `access_token`. The receiving server needs both values plus its own organization key. Keep them on the server. The website flow below obtains the connection ID and token through the callback instead.

**Website integration with the [sample portal](../apps/sample-portal)**

1. Expand **Integrate this event**, select the role and choose **Copy server configuration**. In your private repository-root `.env`, replace the corresponding settings with the generated values. Keep unrelated settings intact. Replace the key placeholder with your own organization key. Keep it out of version control.
2. Check that `LEASH_PORTAL_URL` is the portal origin only, locally `http://127.0.0.1:3001`. The [environment template](../.env.example) matches the default read preset. If you changed the rules, use the generated role, resource and action for your event. Shell values take precedence over the file.
3. From the repository root, run `pnpm install --frozen-lockfile`, then `pnpm build:packages` and `pnpm dev:portal`. Restart the portal after configuration changes. Open [the local connection page](http://127.0.0.1:3001/connect).

The starter's `/connect/start` creates a state-bound S256 PKCE request. `/connect/callback` checks state and issuer and exchanges the single-use code on the server. The resulting credential stays in an HttpOnly cookie. `/connect/actions.ts` checks authorization before returning the demonstration resource. Disconnect revokes that token. Reconnect after its one-hour expiry; there is no refresh token.

For your own product, select **Operation to check** in the integration kit. A user approves the entire role. Your server checks each requested action and exact resource separately. The [Node SDK example](../packages/sdk/README.md#connect-an-agent-to-your-product) covers session creation, callback exchange and enforcement. For a different backend, follow the [connection protocol](agent-platform.md#organization-integration). Keep the API key out of browser code, URLs, public environment variables and logs. Workspace sessions intentionally cannot call integration endpoints.

### Pair a local assistant

For a GitHub read, restrict the event to the installed repository (for example `github:acme/docs`) and grant only `github:repo`. Keep the workspace key on that workspace's receiving server. A connection token authorizes calls within the approved role and quota. Never give an assistant the workspace key.

After approval, request a one-time pairing code for the connection in the owner dashboard. On a trusted machine set `ONLEASH_API` and `ONLEASH_PAIR_CODE` privately and run `node examples/integrations/local.mjs` within 60 seconds. Clear the code from the environment. Follow the [MCP host example](../examples/integrations/README.md#local-mcp) using the resulting credential file. It expires within one hour. Request a new code if pairing expires. Revoke the grant to end access and remove the local file.

For denied calls, check the repository, role and remaining quota before retrying. If access continues after revocation, stop the integration and use the [private security route](support.md#contact). Share only sanitized errors for general support.

## 4. Prove enforcement

1. Open your app's `/connect`, choose **Connect with onleash**, select a registered agent and approve the role.
2. Choose **Return to the event**, then **Read protected event resource**. Check the allowed decision and usage in Leash.
3. Return to `/platform#agents` in the owner tab. Under **Agents**, refresh the list, find the connection and choose **Manage access**, **Revoke connection** and **Confirm revocation**. Keep the portal connected and repeat the read. Expect **Access denied: inactive**. Disconnecting the browser first would skip the test of the revoked connection.
4. Use a separate active test grant for the [refusal checks](#check-refused-requests) below so revocation cannot mask the reason for refusal.

Revocation is permanent for that agent/event pair; reconnecting an active grant does not reset its quota. Use a new event for another rehearsal after revocation. Never return protected content when the API times out or returns a denial. Usage counts authorized calls, not completed tasks or model tokens.

### Check refused requests

Use a separate invitation with the default read rules and a short future expiry. Send this request from a trusted server to the trial API. Replace the placeholders privately. Use a fresh UUID for each distinct operation and reuse it only when retrying the exact same request.

```http
POST /v1/platform/authorize HTTP/1.1
Host: 127.0.0.1:3292
Authorization: Bearer <organization-key>
Content-Type: application/json
Idempotency-Key: <operation-uuid>

{
  "connection_id": "<connection-uuid>",
  "access_token": "<runtime-credential>",
  "action": "tasks:read",
  "resource": "demo:research"
}
```

First confirm the original request returns HTTP 200, `allowed: true` and `replay: false`. Change one field at a time, starting each check from the original request. A successful HTTP status alone never authorizes a read.

| Change | Expected result |
| --- | --- |
| Replace the token with 43 lowercase x characters | HTTP 403, `denied` |
| Use `tasks:write` | HTTP 200, `allowed: false`, `permission_denied` |
| Use `demo:other` | HTTP 200, `allowed: false`, `resource_denied` |
| Wait until the event ends, then repeat the original request with a fresh operation ID | Denial. An expired token returns HTTP 403. An inactive grant with a still-valid token returns `allowed: false`. |

For the outage check, start with a working portal read on an active connection. In the trial-only portal configuration, temporarily point `LEASH_API_URL` to an unused loopback port and restart only the portal. Repeat the read in the same tab. Confirm the portal withholds the protected content. Restore the original URL, restart the portal and confirm the active read works again.

## Workspace notifications

Workspace owners can opt into [external limit alerts](workspace-notifications.md) under **Workspace usage → External notifications** when an operator has configured a destination. Each alert has its own unsubscribe button.

## Workspace usage trends

When enabled, open a workspace and select **Workspace usage → View last 7 days**. Choose all executions, repository reads, comments or research jobs. **Refresh trends** takes a new snapshot. Closing the chart discards the loaded counts. Switching workspace resets the view.

Dates follow the UTC quota reset. The chart includes today and up to six earlier dates, starting no earlier than the day the workspace opened. **Opened** and **So far** mark partial days. Zero means no quota charge in the selected category. A comment counts once within all executions. Retries of one operation share its original charge, and a failed operation may still have consumed quota. These figures cannot establish completed work or provider billing.

Operators can enable the preview with `ONLEASH_WORKSPACE_ANALYTICS=true` on the API. The default is off. The dashboard requests history only when opened or refreshed. The [manager endpoint](route-permissions.md) uses the existing activity permission and execution ledger. Ordinary members cannot read it. No additional event collection, identifiers for individual operations or persistent analytics store are required.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Workspace fails to load after sign-in | Choose **Retry workspace** to reuse the session. If it expired, disconnect and reopen the existing organization. For a missing context route, check that the dashboard targets the matching API release and that the proxy routes `GET /v1/platform/organization/context`. Creating another workspace or rotating the key will not restore a missing route. |
| Workspace cannot sign in | Correct organization's key, API readiness, disabled organization, expired session |
| Connection cannot start | Event is active, selected role exists, callback matches exactly |
| Callback fails | Start again in the same browser; codes last 60 seconds and work once |
| Protected operation denied | Exact resource/action, token expiry, call limit, event expiry, revocation |
| Missing GitHub/ENS evidence | Research jobs are separate from sponsor qualification; use the qualification dashboard and configure its adapters |

For webhook qualification, use a private portal database role, organization ID and the signed receiver in the starter. See [portal setup](../apps/sample-portal/README.md) and [deployment operations](vercel-deployment.md). Webhook setup is not required for ordinary agent connections.

## Local webhook trial

With a disposable PostgreSQL database configured as described in [local setup](local-setup.md), run `pnpm exec vitest run apps/api/test/api.test.ts`. The [receiver](../apps/api/test/independent-receiver.ts) uses Node's Web Crypto and SQLite directly. It imports no server or SDK code. The harness pins a public key from the test API, supplies the expected organization, request and run, and routes the worker's serialized body and delivery ID to a loopback HTTP server. Production egress checks stay unchanged.

The receiver records one evidence row only after verifying both signatures, audience, delivery header, run and validity window. It rejects altered, stale or misdirected data before duplicate handling. Authenticity alone grants no access. The in-memory store and test trust configuration are disposable. This exercise covers neither public TLS delivery nor persistence across a receiver restart.

The [lifecycle tests](../apps/api/test/api.test.ts) simulate losing a response after commit. Repeating the same delivery, including two concurrent requests, preserves one effect. A separate test advances the retry schedule after each simulated 503. After eight attempts the API lists redacted failure metadata and automatic sends stop. One authorized manual retry can then deliver the original event while consent and evidence remain valid.
