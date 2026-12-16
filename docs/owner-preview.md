# Owner platform preview

Use Docker Desktop with Linux containers. Run these commands from the checkout containing this file. Ports 3000, 3002 and 5432 bind to loopback. The Compose project has its own PostgreSQL 17 volume. The one-shot init service applies migrations to this database only. The API and worker use a restricted database login. A separate worker starts after the API and managed runtime are healthy. See [worker operations](worker-operations.md) for checks and recovery.

```sh
docker compose -p onleash-owner -f compose.yaml -f compose.local.yaml build api
# On upgrades, stop the previous worker before replacing its shared network.
docker compose -p onleash-owner -f compose.yaml -f compose.local.yaml stop worker
docker compose -p onleash-owner -f compose.yaml -f compose.local.yaml up -d --no-build --wait --wait-timeout 150
```

1. Visit [the guided demo](http://localhost:3000/demo). Try editing the comment, reviewing it and revoking access. Reloading restarts the sample. No GitHub writes occur.
2. Open [the platform](http://localhost:3000/platform) using localhost consistently. Sign in with an existing wallet or configure GitHub. Add a passkey under Settings within five minutes of sign-in. Removing a passkey leaves the original provider available.
3. Register an external Ed25519 public key with a runtime signature or create a managed research agent. Its private signing material is derived from a seed in a dedicated Docker volume. Never reuse these development keys for a hosted deployment.
4. Check activity and metrics in the agent profile. A pause affects future access. Resume restores eligibility under current grants. External key rotation requires both signatures, revokes all connections for the agent and requires new consent. Keep the old key until the change succeeds.
5. To stop the stack while retaining volumes, run `docker compose -p onleash-owner -f compose.yaml -f compose.local.yaml stop`.

See the [local operations guide](local-operations.md) for backup verification, agent key rotation, audit history, health checks and private GitHub fixture setup.

## Optional integrations

The root .env is ignored. Set GITHUB_LOGIN_CLIENT_ID and GITHUB_LOGIN_CLIENT_SECRET for a GitHub OAuth application registered with callback `http://localhost:3000/auth/github/callback`. Recreate the API after changing its environment. GitHub login does not grant repository access. Existing wallet users should sign in first and link GitHub from Settings to preserve ownership.

GitHub actions default to disabled. Follow [installation binding](../apps/api/src/services/actions/README.md) and [assistant pairing](../examples/integrations/README.md). A single organization and installation are supported. Use a test repository. Grant only required operations. An organization key belongs only on the receiving server. The local assistant receives a scoped credential. After revocation, already published comments remain on GitHub.

## Local verification

After installing the workspace dependencies and Playwright Chromium, run `node apps/web/test/docker-owner.mjs` against the running stack. This creates a disposable local owner and managed agent, verifies the passkey with a virtual authenticator, tests pause and resume across a reload and emergency pause, removes the credential and signs out. Run `node scripts/docker-restore-check.mjs` with no concurrent writes. It encrypts a temporary in-memory dump, restores into a newly named local database, compares migration checksums and core counts, then drops only the drill database. This does not create a retained backup or include key volumes.

## Release status

This preview has no hosted credentials or live payment authority. Before public use, complete the [hosting rehearsal](netlify-deployment.md), verify live OAuth and installation binding, test with an independent receiving app and five owners, and measure service consumption. The local restore drill is separate from the required hosted backup and recovery plan. Hosted provider quotas, privacy and deletion, independently reviewed financial controls and public launch are separate release decisions.
