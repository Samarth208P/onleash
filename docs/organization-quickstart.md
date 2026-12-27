# Connect your organization to Leash

This is an owner preview. Check [limits and support](support.md) and the [API reference](api-contract.md) before integrating. Use synthetic data. A hosted deployment can lag the current build.

Leash hosts agent consent and authorization. Your application enforces each decision before returning protected data or performing work. You do not need to deploy Leash or run a database to integrate with the hosted service.

## 1. Open your workspace

For a trial, open `/platform` on the agreed test site and choose **Workspaces** after signing in. Use the [historical hosted preview](https://onleash-pearl.vercel.app/platform/organizations) only if that is your intended environment. Keep the workspace, API and integration key in the same environment. If your agents already belong to a wallet account, sign in with that wallet and link GitHub from Settings before using GitHub sign-in.

Under **Your organizations**, enter a name and choose **Create organization**. You can own up to three active workspaces. Choose **Reveal integration key**, store the one-time key privately and select **Saved securely**. Choose **Open** next to the new organization. GitHub execution requires a verified installation and repository consent. See [connected workflows](connected-workflows.md) for deployment differences and [ownership and settings](connected-workflows.md#transfer-ownership-or-change-workspace-settings) before a handoff or archive.

Save the organization key on your server. The dashboard exchanges it for a one-hour session. Signing out invalidates that session. If you lose the key, rotate it in the owner workspace and update the receiving server. Rotation invalidates the old key and existing organization sessions.

For administrators provisioning a separate organization with the service SQL role from the private root `.env`, the alternative command is below. Skip it if you created a workspace above.

```powershell
pnpm --filter @leash/api organization:create "Your organization"
```

Save the emitted key in a password manager and deliver it privately. This command creates a new organization, so do not rerun it to look up an existing one.

## 2. Publish the access rules

1. Choose **Create event** and keep **Read a protected event resource** selected. The default role is `Researcher`, with action `tasks:read`, resource `demo:research` and a maximum of 20 authorized calls.
2. Set **Access ends** to a future time. For the local receiving portal, enter `http://127.0.0.1:3001/connect/callback` in **Integration callback URL**. For a deployed portal, enter `https://YOUR-APP/connect/callback`. Omit query strings and fragments.
3. Check the exact callback before choosing **Publish event rules**. Use the same portal hostname throughout. A browser that starts on `127.0.0.1` will not send its pending connection cookie to `localhost`.

Publishing creates immutable rules. Owners approve those exact rules. Changing permissions, resource or callback requires a new event and new consent.

## 3. Choose how people connect

**Invitation:** copy the event's hosted invitation. Owners choose an agent and approve. The owner can issue a short-lived connection credential from their workspace for the agent. Your server uses that credential with the authorization endpoint.

**Website integration with the [sample portal](../apps/sample-portal)**

1. Expand **Integrate this event** and select the role. In your private repository-root `.env`, replace the corresponding settings with the generated values. Keep unrelated settings intact. Replace the key placeholder with your own organization key. Keep it out of version control.
2. Check that `LEASH_PORTAL_URL` is the portal origin only, locally `http://127.0.0.1:3001`. The [environment template](../.env.example) matches the default read preset. If you changed the rules, use the generated role, resource and action for your event. Shell values take precedence over the file.
3. From the repository root, run `pnpm install --frozen-lockfile`, then `pnpm build:packages` and `pnpm dev:portal`. Restart the portal after configuration changes. Open [the local connection page](http://127.0.0.1:3001/connect).

The starter's `/connect/start` creates a state-bound S256 PKCE request. `/connect/callback` checks state and issuer and exchanges the single-use code on the server. The resulting credential stays in an HttpOnly cookie. `/connect/actions.ts` checks authorization before returning the demonstration resource. Disconnect revokes that token. Reconnect after its one-hour expiry; there is no refresh token.

For a different backend, follow the exact [connection protocol](agent-platform.md#organization-integration). Keep the API key out of browser code, URLs, public environment variables and logs. Workspace sessions intentionally cannot call integration endpoints.

## 4. Prove enforcement

1. Open your app's `/connect`, connect a registered agent and approve the role.
2. Choose **Return to the event**, then **Read protected event resource**. Check the allowed decision and usage in Leash.
3. In Leash, choose **Manage access**, **Revoke connection** and **Confirm revocation**. Keep the portal connected and repeat the read. Expect an inactive access denial. Disconnecting the browser first would skip the test of the revoked connection.
4. Check that an invalid token, wrong action/resource, expired event or unreachable API also prevents the protected operation.

Revocation is permanent for that agent/event pair; reconnecting an active grant does not reset its quota. Use a new event for another rehearsal after revocation. Never return protected content when the API times out or returns a denial. Usage counts authorized calls, not completed tasks or model tokens.

## Troubleshooting

| Symptom | Check |
| --- | --- |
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
