# @onleash/github

Owner: djay for the request-bound adapter; sam prepared and verified App setup. The setup diagnostic is real and can authenticate the App, obtain a short-lived token scoped to the demonstration repository and read its README.

From root: `pnpm --filter @onleash/github build`, `pnpm --filter @onleash/github typecheck`, `pnpm exec vitest run packages/github`. No standalone server. The package exports compiled `dist` (with a `development` condition pointing at `src`); build it before running the compiled API.

The shared App is `onleash-agents`, ID `6059958`, owned by `Samarth208P`, with Contents/Metadata read-only permissions. Installation `189051315` was verified on `Samarth208P/onleash`. App registration alone does not implement the request-bound consent/installation/state verification.

Configure the GitHub section of the single ignored root `.env` using the [root example](../../.env.example), fill the external private-key path, then run `pnpm github:check` from root. Do not create a package `.env`; legacy service files are rejected. This setup-only command selects `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY_FILE`, and `GITHUB_DEMO_REPOSITORY` from the shared file. Its JWT is RS256, valid for five minutes with clock-skew allowance. It verifies identity/permissions/selected-repository installation, then requests a one-repository read-only installation token. Keys/JWTs/tokens/README content are never printed or written; output contains public identifiers and the observed token expiry. The short-lived diagnostic token expires normally; no long-lived token is cached. Do not add the `.pem` to Git or a frontend bundle.

Private App keys stay outside the repository under the operator's protected environment; never transfer them through chat, Git or PRs. No setup diagnostic may be substituted for a participant's request-specific GitHub access check. Read [configuration](../../docs/required-configuration.md).

## Request-bound runtime

All calls use `fetch` with a 15-second limit. Keys, JWTs, OAuth codes and tokens are never logged, stored or put in outcomes.

- `signStartState` / `signVerifiedState` / `verifyInstallState`: HMAC-SHA256 tokens (`LEASH_GITHUB_STATE_SECRET`, at least 32 bytes) carrying the request ID, a one-time nonce and an expiry. The *start* state (15 minutes) goes to GitHub; the *verified* state (5 minutes) also carries the installation and GitHub user and is posted to the API, which consumes the nonce.
- `confirmInstaller({ code, installationId }, client)`: exchanges the OAuth code from the install callback, checks that `GET /user/installations` includes the installation, returns the GitHub user, then revokes the user token.
- `checkGithubAccess(api, { installationId, repo })`: `verified` only when the installation is active, belongs to the repository owner, has no permission other than Contents/Metadata read (and has Contents read), and a token narrowed to that one repository can read it. Ordinary 4xx is `failed`; network errors, 5xx, 429, 403 rate limits identified by provider headers, and onleash's own App authentication failures are `unavailable`. Quotas never become a false participant denial.
- `getRepoToken(api, { installationId, repo })`: a short-lived one-repository read token for the agent tools in row 5.
- `createGithubAppApi({ appId, privateKey })` signs App JWTs (RS256, five minutes).

The transport refuses redirects, bounds streamed JSON to 1 MiB and cancels rejected/oversized responses. Provider error bodies and credentials are never included in outcomes or errors. Hosted API configuration accepts literal multiline `GITHUB_APP_PRIVATE_KEY` instead of `GITHUB_APP_PRIVATE_KEY_FILE`; choose exactly one. Web OAuth still requires its client ID/secret, the registered callback and matching state secret. An App private key alone cannot complete participant authorization.

### Create your own test App (free)

1. GitHub → Settings → Developer settings → GitHub Apps → **New GitHub App**.
2. Name it anything unique (for example `leash-dev-<you>`); homepage `http://127.0.0.1:3000`.
3. **Callback URL**: `http://127.0.0.1:3000/github/callback`. Tick **Request user authorization (OAuth) during installation**. Leave "Expire user authorization tokens" ticked.
4. **Webhook**: untick Active.
5. **Repository permissions**: Contents → Read-only. Metadata stays Read-only. Nothing else.
6. **Where can this GitHub App be installed?** Only on this account. Create.
7. On the App page: note the App ID and slug, copy the Client ID, **Generate a new client secret**, and **Generate a private key** (save the `.pem` outside the repository).
8. Root `.env`: set `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_FILE` (external path), `GITHUB_APP_SLUG`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET` and one shared `LEASH_GITHUB_STATE_SECRET`. The API and web commands select their own required fields. Generate the state secret with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` in a private terminal. Hosted projects still need their respective configuration injected through the hosting service; never upload the root file.

Set `LEASH_WEB_URL` to the canonical web origin; its `/github/callback` must match the registered callback exactly. The web process also receives this public origin for direct authorization.

For an App that is already installed, the participant chooses **Authorize existing installation**. This starts the documented [web application flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) with signed request state and S256 PKCE. The setup token and verifier remain in an HttpOnly cookie. On return, the server derives the repository from the trusted participant API, verifies the returning user's installation and exact accessible repository, then posts the unchanged signed installer state to the API. The ephemeral user token is revoked after the lookup. The API still verifies installation permissions and consumes the nonce once.

Fresh installation remains available through **Install the onleash GitHub App**. Updating an existing installation does not guarantee a user-authorization callback: GitHub's [Redirect on update setting](https://docs.github.com/en/apps/maintaining-github-apps/modifying-a-github-app-registration#adding-or-updating-a-setup-url) applies to a configured setup URL, which OAuth-during-installation replaces. Do not uninstall an App to force a fresh callback. Local tests cover the protocol and outgoing URL; only the real GitHub callback establishes hosted verification.
