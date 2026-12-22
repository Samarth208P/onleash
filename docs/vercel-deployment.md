# Hosted deployment

## Production status · 18 December 2026

Vercel Hobby serves the owner dashboard, sample portal, API and Mumbai worker. Supabase runs application migrations through 0011. The migration rehearsal and grant checks passed, and all 36 application tables had row-level security enabled. The public signing key was unchanged. Hosted wallet sign-in and sign-out passed. The passkey challenge used the dashboard domain. GitHub sign-in reached GitHub with the expected callback and no repository scope. Completing the authorization still requires a consenting user.

This is the historical Vercel deployment record. The hosted 0011 deployment and the URLs below do not establish current readiness. Start the [Docker owner preview](owner-preview.md) for current development. Follow [change review](change-review.md) before any new deployment.

Configure `GITHUB_LOGIN_CLIENT_ID`, `GITHUB_LOGIN_CLIENT_SECRET` and `GITHUB_LOGIN_WEB_ORIGIN=https://onleash-pearl.vercel.app` on **onleash-api** in Production. Use `https://onleash-pearl.vercel.app/auth/github/callback` as the exact OAuth callback. Redeploy the API after changes. The owner OAuth app is separate from the repository installation and the participant integration. Keep repository writes disabled until the installation and organization binding have been checked.

Dashboard and portal follow main. Stage the API separately and check the migration ledger before promotion. The API requires the exact migration versions and checksums it ships. Historical deployment IDs below identify the original rollout. Use Vercel to find the current targets before any rollback.

## Original deployment · 5 December 2026

| Component | Public URL | Deployment |
| --- | --- | --- |
| Web / owner and organization workspace | https://onleash-pearl.vercel.app/platform | `dpl_D33EwUdY72RW3Y32au8wSt7xu2zh` |
| Receiving organization demo | https://onleash-portal.vercel.app/connect | `dpl_BQVNHREBe7VY4WimVAtB1gPG1jsP` |
| API | https://onleash-api.vercel.app | `dpl_ENH8oPF2HKxhrt1c1MkBRGVBX5Fj` |
| API readiness | https://onleash-api.vercel.app/ready | Checks migration compatibility and SQL reachability, not complete sponsor qualification |

The frontends call the trusted API from server components/actions. SQL credentials and report-signing keys are present only on the API project. The portal holds its own organization credential server-side. Production aliases are accessible without a Vercel login; preview/deployment-URL protection remains enabled. The `onleash` website and `onleash-portal` receiving demo are connected to `Samarth208P/onleash` through Vercel Git integration. Changes to `main` automatically create production deployments; branch previews are disabled. Their existing monorepo root/build settings and production-only environment variables are preserved. API/worker deployments still use the explicit staged CLI process below; they are not connected to Git auto-deployment.

## Runtime layout

`api/index.mjs` forwards to the compiled `apps/api/src/hosted.ts` handler. Each function instance shares initialization and its bounded SQL pool; failed cold starts return a generic 503 and can retry. HTTP functions never start polling workers or migrate tables. `apps/api/src/worker-main.ts` runs the existing independent durable check/outbox queues in a non-root Docker container, using five-second polling and a 120-second shutdown grace period. Database leases preserve retry/recovery behavior. The worker has no public ingress. Both run in Mumbai (`bom1`) near Supabase.

`vercel.api.json` contains the API/worker configuration. CLI 68.6.0 accepted HTTP overrides from `--local-config` but omitted the daemon when that was the only config filename. `scripts/deploy-api.ps1` therefore stages only the inspected CLI upload allowlist in a temporary directory and places the API config at `vercel.json`. It rejects private paths and cleans up its staging directory. This avoids putting an API config at the monorepo root where it could accidentally override frontend deployments.

## Deploy and roll back

The development build includes migrations through **0037**. Apply the entire candidate ledger, followed by `supabase/harden.sql`, and compatible API/worker deployments. It adds the research-only `/agents/*` and `/runtime/health` function routes. Configure `LEASH_RUNTIME_URL`, `LEASH_RUNTIME_SECRET` and `LEASH_AGENT_SEED`; never add a receipt-executor seed to this shared API project. See [connected workflows](connected-workflows.md) for custody, queue limits and rollback. Earlier deployment evidence below remains historical.

First run the normal local checks and review the upload/config changes. Apply application migrations using the separate administrator env, then execute `supabase/harden.sql`; do not deploy with an unprotected new table. Use only the restricted runtime DSN in Vercel. See [Supabase operations](supabase-setup.md).

```powershell
# From the repository root; the API helper deliberately requires -Production.
pwsh -File scripts/deploy-api.ps1 -Production
vercel deploy --project onleash --scope samarth208ps-projects --prod --yes --logs
vercel deploy --project onleash-portal --scope samarth208ps-projects --prod --yes --logs
vercel daemons inspect worker --project onleash-api --scope samarth208ps-projects
```

Cloud secret changes require redeployment. Set the API signing key using a literal multiline `LEASH_SIGNING_KEY` secret; omit `LEASH_SIGNING_KEY_FILE` in cloud. Local file loading remains supported, but setting both sources fails validation. GitHub private-key loading follows the same alternative-source rule. Upload secret values through stdin/private tooling, never command-line values, Git, logs or browser JavaScript. Never upload the administrator database URL.

For rollback, promote only a tested build compatible with the exact deployed ledger. API rollback also rolls its daemon image; inspect worker health afterward. Do not reset the database, delete grants/history, downgrade the ledger or rotate canonical signing/setup keys as a rollback. Old starter frontend deployments remain in Vercel history but do not implement the platform.

## Production configuration

The connected workflow additionally uses API/worker `LEASH_RUNTIME_URL`, `LEASH_RUNTIME_SECRET`, `LEASH_AGENT_SEED`, `GITHUB_APP_ID`, inline `GITHUB_APP_PRIVATE_KEY` and `LEASH_GITHUB_STATE_SECRET`. The App access diagnostic and hosted research flow passed. Web `GITHUB_APP_CLIENT_ID`/`GITHUB_APP_CLIENT_SECRET` remain configured for OAuth callbacks. Never add the receipt executor seed to this API project. The portal uses `research:run` and `github:Samarth208P/Leash`.

- API: `DATABASE_URL` (restricted session-pooler login), `DATABASE_SCHEMA=leash`, `LEASH_SIGNING_KEY`, `LEASH_SETUP_SECRET`, `PUBLIC_API_URL=https://onleash-api.vercel.app`, read-only `LEASH_SEPOLIA_RPC_URL`.
- Web: `LEASH_API_URL=https://onleash-api.vercel.app`, `NEXT_PUBLIC_RECEIVER_URL=https://onleash-portal.vercel.app`. Extension wallets work without a Reown project ID.
- Portal: API/web/portal origins, dedicated `LEASH_ORGANIZATION_KEY`, `LEASH_EVENT_ID`, role `Researcher`, resource `demo:research`, action `tasks:read`, and public Sepolia RPC. The webhook receiver also needs `LEASH_ORGANIZATION_ID` and `PORTAL_DATABASE_URL` (its own `portal` schema); until both are set, `/api/leash/webhook` answers 503 and Leash keeps retrying.

The configured event runs public repository research on `Samarth208P/Leash`, with 20 authorized calls per agent and expiry **2027-01-05 00:00 IST**. Create a new event and update portal configuration when it expires; do not silently extend existing consent. The demo organization credential is stored privately on Sam's machine at `%USERPROFILE%\.leash\services\leash\hosted-demo-organization.json`; use it in the organization workspace or qualification dashboard. It is not a public example key. Wallet-authenticated organization creation is now enabled; one organization per wallet, with a one-time integration key and explicit recovery rotation.

## Verification

`LEASH_HOSTED_SMOKE=1 BROWSER_CHANNEL=msedge node apps/web/test/hosted-platform.mjs` explicitly enables a production smoke check. On PowerShell set the two variables with `$env:...` first. It creates a labeled agent using disposable software-wallet/Ed25519 signatures, performs actual cross-site popup consent and code exchange, reads the protected demo resource, verifies usage, revokes access, checks denial, then disables the test agent and signs out. It retains audit history and never deletes hosted tables. This is not evidence of an installed wallet extension or a live agent endpoint.

Also verify `/ready`, canonical JWKS, unauthorized 401 responses, the daemon instance and an actual queued request. Do not use the ordinary local test suite against Supabase; it creates/drops test schemas. Hosted SQL probes must be narrow/read-only or explicitly scoped to the deployment operation.

## Free-tier and product limits

Vercel Hobby was read back as `hobby`. [Daemon quotas](https://vercel.com/docs/daemons/limits) are 5 active CPU-hours and 420 GB-hours of provisioned memory per team/month. The worker requests 1 GiB, so uninterrupted execution exhausts memory quota after about 17.5 days; other daemons reduce that allowance. Vercel stops Hobby daemons at quota and does not bill overages. This is a bounded demo deployment, not a 24/7 production SLA. Scale the worker to zero when the demo is not in use (`vercel daemons scale worker bom1=0 --project onleash-api --scope samarth208ps-projects`); restore `bom1=1` before qualification. Platform registration/connections remain HTTP/database operations, but queued qualification and webhooks require a running worker. A free fallback is the same worker on existing hardware with securely supplied canonical runtime secrets. Do not upgrade automatically or configure a paid fallback.

[Supabase Free](https://supabase.com/pricing) limits and inactivity pausing still apply. Do not manufacture keep-alive traffic; at quota/pause, report unavailable and resume within the free plan.

The hosted **agent connection platform** is operational. Full participant qualification still requires separate GitHub App verification, dedicated operational signers, per-request approvals and execution evidence. Missing integrations remain unavailable. No wallet private keys, chain writes, model API or invented research result was added by deployment.
