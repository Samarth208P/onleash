# Connect your organization to Leash

This is an owner preview. Check [limits and support](support.md) and the [API reference](api-contract.md) before integrating. Use synthetic data. A hosted deployment can lag the current build.

Leash hosts agent consent and authorization. Your application enforces each decision before returning protected data or performing work. You do not need to deploy Leash or run a database to integrate with the hosted service.

## 1. Open your workspace

Open [organization setup](https://onleash-pearl.vercel.app/platform/organizations). Sign in to create an organization or enter an existing organization key. If your agents already belong to a wallet account, sign in with that wallet and link GitHub from Settings before using GitHub sign-in.

In the local owner build, sign in and open **Your organizations**. You can own up to three active workspaces. Save the one-time integration key before opening another workspace. Rotating the key invalidates the prior key and that organization's sessions. GitHub execution requires a verified installation and repository consent. See [connected workflows](connected-workflows.md) for deployment differences. See [ownership and settings](connected-workflows.md#transfer-ownership-or-change-workspace-settings) before a handoff or archive.

Save the organization key on your server. The dashboard exchanges it for a one-hour session. Signing out invalidates that session. If you lose the key, rotate it in the owner workspace and update the receiving server. Rotation invalidates the old key and existing organization sessions.

Administrator provisioning, using the service SQL role from the single private root `.env`:

```powershell
pnpm --filter @leash/api organization:create "Your organization"
```

Save the emitted key in a password manager and deliver it privately. This command creates a new organization, so do not rerun it to look up an existing one.

## 2. Publish the access rules

The workspace starts with a read-only research preset: role `Researcher`, action `tasks:read`, resource `demo:research`, maximum 20 authorized calls. Choose the end date and adjust the rules before publishing. For the receiving portal starter, register exactly `https://YOUR-APP/connect/callback` (local development: `http://localhost:3001/connect/callback`). The API allows HTTPS or loopback HTTP, without query strings or fragments.

Publishing creates immutable rules. Owners approve those exact rules. Changing permissions, resource or callback requires a new event and new consent.

## 3. Choose how people connect

**Invitation:** copy the event's hosted invitation. Owners choose an agent and approve. The owner can issue a short-lived connection credential from their workspace for the agent. Your server uses that credential with the authorization endpoint.

**Website integration:** expand **Integrate this event** and copy its generated configuration into your server environment. Add your private organization key there. Use [apps/sample-portal](../apps/sample-portal) as the working Next.js starter; install from this monorepo with `pnpm install --frozen-lockfile`, run `pnpm build:packages`, then `pnpm dev:portal`. Set `LEASH_PORTAL_URL` to the origin that exactly matches your registered callback. A Next.js host can build it with root directory `apps/sample-portal`; keep secrets server-only.

The starter's `/connect/start` creates a state-bound S256 PKCE request. `/connect/callback` checks state and issuer and exchanges the single-use code on the server. The resulting credential stays in an HttpOnly cookie. `/connect/actions.ts` checks authorization before returning the demonstration resource. Disconnect revokes that token. Reconnect after its one-hour expiry; there is no refresh token.

For a different backend, follow the exact [connection protocol](agent-platform.md#organization-integration). Keep the API key out of browser code, URLs, public environment variables and logs. Workspace sessions intentionally cannot call integration endpoints.

## 4. Prove enforcement

1. Open your app's `/connect`, connect a registered agent and approve the role.
2. Read the protected resource. Check the allowed decision and usage in Leash.
3. Revoke that connection in Leash and try the resource again. It must be denied.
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
