# onleash web

## Sepolia status and consent

Open [Sepolia status](http://127.0.0.1:3000/evidence) without connecting a wallet. The overview checks the shared ENS parent, the issuer’s registration-only grant, ERC-8004, the account factory and the pilot receipt contract. The receipt check confirms code presence and the organizer address only. A passing overview cannot grant access or certify a particular account.

- `/evidence#transactions` lists the seven saved parent deployment transactions with explorer links. `/evidence#pilot` shows the earlier agent run. Neither section refreshes receipts.
- `/evidence#privacy` explains correlation risks, withdrawal and private verification. Keep signed reports and private openings out of explorers and support messages.
- The participant page shows the public fields and the signing deadline. Signing records a decision. The organizer applies the change separately and refreshes the request checks. The receiving portal verifies current evidence before admitting an agent.

`GET /evidence/status` uses a fixed server-side Sepolia PublicNode endpoint with CCIP Read disabled. It accepts no lookup parameters and queries no sender balances. Responses contain only the block number, observation and expiry times, and five check states. Requests share a read for up to 30 seconds per server instance. An inconsistent snapshot or network failure returns 503. A partial read marks individual checks unavailable. If the parent cannot be verified, the permissions check is skipped. Results disappear after five minutes. Refresh to retry. A mismatch requires review before publication.

When changing deployments, review the public parent manifest, the pilot receipt and roles, and the identity package’s pinned contracts together. The browser never needs RPC credentials, private keys or a participant token to view these checks.

Start the Docker [owner preview](../../docs/owner-preview.md) for `/demo`, `/platform`, `/platform/organizations` and `/platform/connect`. Its API checks the [full ledger](../../docs/change-review.md). The earlier `/dashboard` and `/participant/[token]` flows support qualification. The commands below start the web app separately.

Owner of frontend integration: djay. Scout provides the public landing page, guide, organizer workspace and participant wallet flow. Run `pnpm install --frozen-lockfile` and `pnpm build:packages` from the root, then `pnpm --filter @leash/web dev`. Open http://127.0.0.1:3000. For a production build use `pnpm --filter @leash/web build` followed by `pnpm --filter @leash/web start`.

## Using the app

The owner workspace now supports wallet-owned organization creation/key rotation, managed research agents and job history/cancellation. Its organization session is shared with the qualification dashboard using `leash-organization-session`, an HttpOnly, SameSite=Lax cookie at `/` (Secure in production). Legacy scoped cookies are cleared on sign-in/out. See [connected workflows](../../docs/connected-workflows.md) for custody and API authority.

- Open an owned organization from the owner workspace, or enter an existing organization key. The key is exchanged for a one-hour shared organization session. Serve over HTTPS outside loopback. Disconnect ends the visible sessions in Leash and clears the cookies. Never use an organization key in a URL.
- Create a request with a deadline within 30 days. Copy the private participant invitation before leaving the confirmation page. Each unchanged submission retries with its original idempotency key while the form remains open. The API does not reissue the private URL on a list/detail read.
- Participants open their invitation, review the exact consent statement, then connect their own wallet through the RainbowKit dialog (browser-extension wallets always; MetaMask, Rainbow and WalletConnect QR when a project ID is set). The page supports the real GitHub App installation flow (below), wallet challenges and external-agent signature challenges. It does not provision operator/runtime adapters.
- Inspect requested checks, timestamps, evidence and report downloads from a request. Refresh queues the selected existing check. Open the receiving portal for independent verification. A completed run alone does not grant admission.
- Production renders all workspace routes without a connection. Server actions validate API responses and display failures in a dismissible top notification. Unknown counts remain blank. No sample records or simulated wallets enter the product.

## Configuration and checks

Use the single [root `.env`](../../.env.example), following [local setup](../../docs/local-setup.md). `dev`, `build` and `start` pass only web settings from that file; hosting/shell settings take precedence. Do not create an app `.env.local`. Set `LEASH_API_URL` on the server and `NEXT_PUBLIC_RECEIVER_URL` at build time when using a remote receiving portal. `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` (optional, build time) is a free [Reown](https://cloud.reown.com) project ID; it is public by design. Add the site's origin to the project's allowed domains. Without it, only browser-extension wallets are offered. Keep setup tokens out of HTTP logs and analytics. The old `LEASH_API_MOCK` switch has no effect. Mock fixtures remain restricted to tests.

Run `pnpm --filter @leash/web typecheck`, `pnpm vitest run apps/web` and `pnpm --filter @leash/web build`. To exercise the production browser flow, build the API and web app, set `TEST_DATABASE_URL` to a **local** PostgreSQL instance where the test user may create a temporary database, then run `node apps/web/test/live-frontend.mjs`. Set `BROWSER_CHANNEL=msedge` to use installed Edge. The test creates and removes its own database, key and processes on ports 3190 and 3192.

GitHub installation (optional, server-side only): set `GITHUB_APP_SLUG`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET` and `LEASH_GITHUB_STATE_SECRET` (at least 32 random bytes, identical to the API's value). Without all four the GitHub step says the App isn't set up. With them, the participant's "Install the Leash GitHub App" button calls a server action that signs a 15-minute start state, keeps the setup token in an HttpOnly cookie keyed by the state's nonce (the token never goes to GitHub) and redirects to `github.com/apps/{slug}/installations/new`. GitHub returns to `/github/callback` (`src/app/github/callback/route.ts`), which checks the state and cookie, exchanges the OAuth code to confirm the returning GitHub user can see the installation, signs a 5-minute verified state and posts it to the API. The participant lands back on the invitation with a `?github=` status message. Open the page on the same host as the App's callback URL (`127.0.0.1` vs `localhost` matters for the cookie).

After consent, review and sign separate Sepolia publication and policy approvals. Each preview expires after at most five minutes.

## Agent platform

`/platform` contains owner and organization workspaces. `/platform/connect?event=<event-id>` is the hosted consent page; integrations use `?session=<session-id>` for a PKCE callback. Owners sign in using the existing wallet dialog, then prove their agent key. The organization key is exchanged once for a one-hour organization session, and only that session is kept in an HttpOnly cookie; sign-out deletes it in Leash. Owner sessions also last one hour. Only session sign-in uses the owner wallet; agent registration uses an external Ed25519 runtime signature. Use the same `LEASH_API_URL`; no additional web environment variable is needed. See [platform setup](../../docs/agent-platform.md).

After `pnpm build`, run `node apps/web/test/platform-browser.mjs` with a disposable local `TEST_DATABASE_URL` and optionally `BROWSER_CHANNEL=msedge`. It launches ports 3290-3292, uses disposable test wallets, exercises the real API/database and consent popup, and removes its test database. Screenshots go to ignored `artifacts/platform/`. This does not validate an installed wallet extension or hosted deployment.

### Required browser journeys

Build the API and web app, set a disposable loopback `TEST_DATABASE_URL`, and run `pnpm exec playwright install chromium firefox webkit`. Run `pnpm test:e2e` once per engine with `ONLEASH_REQUIRE_JOURNEYS=1` and `ONLEASH_BROWSER` set to `chromium`, `firefox` or `webkit`. Run sequentially because the suites share ports. Chromium is the default.

The WebKit fixture uses a loopback HTTPS server for secure cookies. It requires OpenSSL on PATH or the standard Git for Windows installation. Its one-day test certificate and key are generated in memory. Only the WebKit test contexts and readiness check accept the self-signed certificate. Firefox tests touch input at a narrow viewport without mobile device emulation. Virtual passkey testing and JavaScript heap sampling use Chromium DevTools. All three engines exercise export contents and workspace permissions. Device and hosted provider checks remain separate.

For a local CPU-constrained export sample, set `ONLEASH_PROFILE_EXPORT=1` and run `pnpm exec playwright test -g @export` in Chromium against the disposable database. Leave the full-suite reporter off for this filtered run. The test applies a fourfold CPU slowdown before navigation and reports navigation duration, elapsed time from the CSV click until automation observes the stop button, and sampled JavaScript heap during both JSON parts. The feedback interval includes automation overhead. This does not simulate a physical device's memory limit or network.

## Hosted validation

The production workspace is https://onleash-pearl.vercel.app/platform and its API is https://onleash-api.vercel.app. The receiving demo is https://onleash-portal.vercel.app/connect. See [deployment operations](../../docs/vercel-deployment.md) for secrets, quotas, event expiry and remaining qualification prerequisites.

To explicitly exercise the hosted connection flow from PowerShell, set `$env:LEASH_HOSTED_SMOKE='1'` and `$env:BROWSER_CHANNEL='msedge'`, then run `node apps/web/test/hosted-platform.mjs`. It uses disposable signing keys, creates a labeled hosted test agent, performs consent/access/revocation, disables the agent and retains audit history. It does not truncate or drop any hosted data, perform chain writes, prove endpoint liveness or test an installed wallet extension. Screenshots stay in ignored `artifacts/platform/`.

## Visual system

The interface follows the Slush style: a black page of large rounded panels, a floating navigation that folds into a plus button on scroll, condensed Anton display lettering (free, bundled with `@fontsource/anton`) over Inter text, pastel colour fields and small uppercase pill buttons.

- `src/app/site.css` holds the shell, navigation, panels, app-page headers and footer. `src/app/home.css` and `src/app/home-motion.tsx` hold the home page. `src/app/motion.css` keeps control states and the reduced-motion rules. `src/app/platform/platform.css` styles the workspace.
- Motion uses GSAP (ScrollTrigger, SplitText, Draggable and Inertia, all free in 3.13) and Lenis smooth scrolling. All of it is skipped when the device asks for reduced motion, and the pages are complete without it.
- The 3D pieces in `public/art/` (leash, agent, shield and pass) are our own Blender renders. `art-src/leash_art.py` rebuilds them: `blender -b --factory-startup --python art-src/leash_art.py -- <out_dir> [leash|agent|shield|pass_card]`, then convert the PNGs to WebP. No Slush name, logo, artwork or commercial font is used.
