# Hosted deployment

## Public website onboarding trial

The [owner workspace](https://onleash-candidate-web.vercel.app/platform/organizations) and [website jobs](https://onleash-candidate-web.vercel.app/platform/work) run release `24b6f16` with distinct refresh labels for website jobs and websites, with registration open for synthetic data. See the [integration guide](website-pilot.md) for setup and client restrictions.

| Service | Vercel production deployment |
| --- | --- |
| Web | `dpl_7drtK6cx1z9Y5AbGvjP3fzAKP1uN` |
| API | `dpl_HuWZgvg6LaQT54Cu2fw3Ta6DDtup` |
| Worker | `dpl_53XJ7WdsLb1PrBrAGGinn55iNWFu` |
| Runtime | `dpl_EaAiazzG5zok5KQRpSwYooD6uSbY` |

The migration project verified all 46 earlier checksums and rehearsed migration 0047 with the service grants in a rolled-back transaction. The next build committed the migration and grants together. The database now requires ledger 47. **Do not promote older API or worker builds from the history below against this database.** Use a forward fix with the matching ledger.

The public readiness probe, anonymous denial checks, hosted MCP discovery, demo and GitHub sign-in start passed. No live account, external website installation or blockchain publication was exercised.

## Public web release

Web deployment `dpl_8FrhnhRHEu2hKETzaLVcPZH9Hp6Y` replaced `dpl_DouSdtnJMkfYSrDszgc7dWaALbAS` on [the candidate site](https://onleash-candidate-web.vercel.app). This web-only release updates the homepage, navigation, guide, agent setup and consent screen. Older qualification routes remain available directly. The consent form now uses the selected role and current connection limits when a user creates an agent during a guided session.

Vercel reported the build ready and assigned the public alias. The owner requested self-review only. No additional test suite, browser trial or independent review was performed for this release. Registration and public preview settings are unchanged. The prior web deployment remains the rollback target.

## Guided agent connections on 2 January 2027

The [organization setup](https://onleash-candidate-web.vercel.app/platform/organizations) uses web `dpl_DouSdtnJMkfYSrDszgc7dWaALbAS`. It replaced `dpl_DELjFmhsCT5Dm78g5AyfqoxCtq3j` on the candidate web project. The setup now separates role consent from the individual operation a product checks. With no receiving app configured the demo stays on the same site.

The [API](https://onleash-candidate-api.vercel.app/ready) uses `dpl_5ZjubeJG6ov5nW95sbxBtQU6nj3v`, the worker uses `dpl_Gz4PkLiFXr3Yu9QhymX4XqiHpndm` and the managed research runtime uses `dpl_8gjxEBzQyvj2J5KMecyXm155QBZ1`. These supersede the disabled execution settings below. Keep the runtime URL and secret configured on both API and worker. The runtime holds its own agent seed. Use the [worker function configuration](../scripts/worker-on-demand/vercel.json) with only its two entrypoints, a 120-second API function limit and these deployment overrides.

- API and worker use `ONLEASH_ACTIONS_ENABLED=true` and matching GitHub App IDs. Only the worker has the private signing key. Only the API has OAuth secrets.
- Worker uses `ONLEASH_WORKER_MODE=drain`. The API uses `LEASH_EXTERNAL_WORKER=true` and `ONLEASH_WORKER_ORIGIN=https://onleash-candidate-worker.vercel.app`. Both have the same sensitive worker credential. Keep the restricted database roles separate.
- Keep registration open on web and API at build and runtime and use `ONLEASH_PUBLIC_TRIAL=true` on web. To pause execution, revert the API to `dpl_7QKw6yuLphLi39BjSZJ6Ebakxi2u` and the web to `dpl_DmUftcjo98YMse4D1uAwjspTqPrA`. Inspect in-flight operations and receipts before resuming.

The deployed API reported readiness after the runtime proved signing control and the worker authenticated the API. Anonymous worker requests returned 404. A zero-byte POST can arrive as an empty stream, which the worker now accepts after authentication. Successful queue submissions wake bounded batches. Delayed work beyond a batch may need another wake. No continuous process is running.

The owner completed sign-in twice and created a workspace. A mismatched callback parameter returned 400. Chromium checked the actual callback, cancellation and stale state. Two earlier passkey starts used the web relying party. The GitHub installation callback reached repository review. A read-only database check confirmed one active fixture binding with issues and approved comments. The candidate app adapter read issue 1 using the selected installation. No new comment was posted. The app is private to its owner and still lacks independent installation evidence.

The [browser trial](../apps/web/test/platform-browser.mjs) exercised local receiving apps, consent, code exchange, a protected read, server SDK denial for the wrong resource, replay, quota exhaustion and revocation. It also created managed agents and completed public repository research with an explicitly invoked local worker. A hosted job and a hosted comment receipt remain separate checks. Repeat public smoke checks with `node apps/web/test/closed-release.mjs --managed --github-start`.

## Public workspace preview on 1 January 2027

The owner opened [public registration](https://onleash-candidate-web.vercel.app/platform) after GitHub consent returned the closed-registration notice. No test account was inserted manually. Use test data only. The [sample demo](https://onleash-candidate-web.vercel.app/demo) remains available without signing in.

Web `dpl_DmUftcjo98YMse4D1uAwjspTqPrA` and API `dpl_7QKw6yuLphLi39BjSZJ6Ebakxi2u` use deployment overrides. Set `ONLEASH_REGISTRATION_OPEN=true` at build and runtime on both and `ONLEASH_PUBLIC_TRIAL=true` at build and runtime on web. Keep API `ONLEASH_ACTIONS_ENABLED=false` and override both `LEASH_RUNTIME_URL` and `LEASH_RUNTIME_SECRET` with empty strings for this deployment. Future builds must explicitly repeat these settings to keep the same behavior.

Protected API readiness passed and its temporary automation credential was revoked. After promotion, `node apps/web/test/closed-release.mjs --public-trial --github-start` passed. The API reported registration and login available, managed agents, research jobs and GitHub execution unavailable. This check never creates a user. Hosted capacity, a real session, installation isolation and live dispatch still need verification.

To close registration, promote the previous API `dpl_6BFrKXKbmnT1zMQiW7zZtrBk6WYh` first and then web `dpl_5LkhXxjSihaj9LmQqeEut3ZYByqB` on their respective candidate projects. Repeat the closed checks below. Preserve accounts created during the preview.

## GitHub login rollout on 1 January 2027

The candidate API deployment `dpl_6BFrKXKbmnT1zMQiW7zZtrBk6WYh` replaced `dpl_5fzMtfz9oP7Xe5irNsHXsswBq1DV`. The four client settings were stored as sensitive Production variables on the candidate API. Readiness and capabilities passed before promotion. The temporary automation token was revoked. Public registration and dispatch are disabled.

The deployed [website](https://onleash-candidate-web.vercel.app/platform) offered GitHub sign-in. Chromium intercepted the outgoing authorization request and verified the configured login client ID, exact candidate callback, empty scope and S256 challenge. A mismatched state failed, cancellation consumed the valid flow cookie and replay failed. The anonymous demo and closed-release checks passed. Verify provider consent, owner session creation and installation separately.

Run `node apps/web/test/closed-release.mjs --github-start` to repeat the redirect, cancellation and replay checks. This starts one expiring login flow and consumes rate quota. The browser intercepts the GitHub authorization request before it leaves the browser. Set only the public `GITHUB_LOGIN_CLIENT_ID` in the test environment to check the exact registration. The test requires no client secret.

## Closed candidate update on 1 January 2027

Web `dpl_5LkhXxjSihaj9LmQqeEut3ZYByqB` and API `dpl_5fzMtfz9oP7Xe5irNsHXsswBq1DV` replaced the previous candidate builds on the same domains with registration closed. The API now reports owner login configuration separately from installation access. Chromium confirmed that the [workspace](https://onleash-candidate-web.vercel.app/platform) showed the unavailable message with no GitHub login button when `github_login` was false. The [sample demo](https://onleash-candidate-web.vercel.app/demo), mobile layout, keyboard decisions and API checks passed. No worker code was deployed as a service.

Local tests with simulated OAuth verified successful returning-owner sign-in and suspension recovery. The [live private fixture](local-operations.md#single-approved-comment-on-1-january-2027) used a separate local app. These checks leave candidate credentials, OAuth consent and installation verification outstanding.

## Closed public candidate on 31 December 2026

The [web deployment](https://onleash-candidate-web.vercel.app) (`dpl_2pVbjr5iigif6M197G4t6Z1iHhHm`) and [API](https://onleash-candidate-api.vercel.app/ready) (`dpl_5uYz7g2Eghtc8SXN98AuskYhQUK4`) were built from the working tree based on 6f52f4d. Both use Node 22 and explicit deployment and build overrides of `ONLEASH_REGISTRATION_OPEN=false`. Web uses the Next.js preset rooted at apps/web. The API upload included only the HTTP entrypoint with its migrations and certificates. It omitted the daemon and runtime function. Keep the worker separate. The historical deployment script targets a different project.

Run `node apps/web/test/closed-release.mjs` against these domains while registration is closed. The [anonymous checks](../apps/web/test/closed-release.mjs) passed. Health, readiness and public keys returned 200. The agent list returned 401. The live API pool verified its grants and ledger. Signup and managed agent creation reported false. Research jobs report configured runtime settings but no worker or runtime was deployed. Do not rely on execution until tested.

The homepage, guide, help, demo, platform and organization page returned 200. Incomplete login and installation callbacks redirected to local failure pages with no-store, no-referrer and noindex. Chromium verified mobile editing, approval, receipt inspection, revocation, rejection and reset with only same-origin GET requests. Narrow theme and keyboard tests passed. The [guided demo](https://onleash-candidate-web.vercel.app/demo) uses sample data. No real user was enrolled and no GitHub publication occurred.

## Candidate registrations

Use the [candidate registrations](environment-boundaries.md#candidate-checks-on-31-december-2026) for the current release. Keep the historical credentials and redirects separate.

## Production status · 18 December 2026

Vercel Hobby serves the owner dashboard, sample portal, API and Mumbai worker. Supabase runs application migrations through 0011. The migration rehearsal and grant checks passed, and all 36 application tables had row-level security enabled. The public signing key was unchanged. Hosted wallet sign-in and sign-out passed. The passkey challenge used the dashboard domain. GitHub sign-in reached GitHub with the expected callback and no repository scope. Completing the authorization still requires a consenting user.

This is the historical Vercel deployment record. The hosted 0011 deployment and the URLs below do not establish current readiness. Start the [Docker owner preview](owner-preview.md) for current development. Follow [change review](change-review.md) before any new deployment.

The historical owner login used `https://onleash-pearl.vercel.app/auth/github/callback`. The owner OAuth app is separate from the repository installation and the participant integration. Keep repository writes disabled until the installation and organization binding have been checked.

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

`vercel.api.json` contains the API/worker configuration. CLI 68.6.0 accepted HTTP overrides from `--local-config` but omitted the daemon when that was the only config filename. `scripts/deploy-api.ps1` therefore stages only the inspected CLI upload allowlist in a temporary directory and places the API config at `vercel.json`. It rejects private paths and cleans up its temporary upload directory. This avoids putting an API config at the monorepo root where it could accidentally override frontend deployments.

## Deploy and roll back

The development build includes migrations through **0041**. Apply the entire candidate ledger, followed by `supabase/harden.sql`, and compatible API/worker deployments. It adds the research-only `/agents/*` and `/runtime/health` function routes. Configure `LEASH_RUNTIME_URL`, `LEASH_RUNTIME_SECRET` and `LEASH_AGENT_SEED`; never add a receipt-executor seed to this shared API project. See [connected workflows](connected-workflows.md) for custody, queue limits and rollback. Earlier deployment evidence below remains historical.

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
