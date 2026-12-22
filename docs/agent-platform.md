# Reusable agent platform



Status: implemented locally; pending final review. Owner: sam; review: djay.



Migration 0003 introduced the original agent grant protocol described here. Start with the [owner preview](owner-preview.md) for current setup and apply the [entire bundled ledger](change-review.md). Existing onboarding and chain approvals remain separate.



The Google sign-in analogy describes the connection-window experience: choose an agent, review access, approve and return. Google authentication is outside the product target, not a missing feature.

## Research and design



Reviewed 2026-12-05. [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html) supports authorization-code protection with PKCE and exact registered redirect matching. Leash uses those protections for its connection handoff, but does not advertise a complete OAuth/OIDC authorization server. [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) makes the resource server responsible for checking audience and scopes. Leash decisions therefore bind organization, event, agent, action and resource; a recipient must enforce them before work. [A2A agent cards](https://a2a-protocol.org/latest/specification/agent-card/) describe discovery and authentication requirements; a card is not an authorization grant or competence certificate.



The product consists of owners, reusable agents, organization events, immutable role policies, consented connections, and an append-only decision history. Event rules include an exact resource, action allowlist, expiry and maximum authorized calls. Changing rules requires a new event and new consent. An owner can lower their own connection limit or revoke it. Organizations can close an event or revoke a connection, never silently enlarge an owner's consent.



The first owner login uses a short-lived, single-use wallet challenge with an explicit API audience. Only EOA message signatures are supported. Session secrets are hashed in PostgreSQL and held in HttpOnly cookies by the web app. Agent registration requires a separate Ed25519 signature from the agent, bound to the authenticated owner and exact submitted metadata. Endpoints are self-reported; registration does not fetch them or certify their safety. Keys are never uploaded.



The hosted connection page works from an event invitation. Integrations can additionally create a short-lived connection session bound to a registered callback, state and S256 PKCE challenge. Consent returns a one-time code; only the originating organization with its verifier can exchange it. The resulting token is audience-scoped, opaque and stored only as a hash. Logs contain decisions and identifiers, never prompts, signatures or tokens.



Usage counts authorization reservations, not model tokens, monetary cost or completed executions. The organization calls the decision endpoint before each protected action and must stop on denial or API failure. Leash cannot constrain an independent agent's tools outside an integrated enforcement point. ENS discovery, GitHub qualification and Bloxchain execution continue through the existing onboarding routes.

## API contract

All paths below start with `/v1/platform`. JSON objects are strict. Organization endpoints use the existing organization bearer key. Dashboard routes (events, close, organization connections, activity and revoke) also accept a one-hour organization session from `POST /organization/session`, so a dashboard keeps only that session in its cookie, never the key. The same session works on `/v1/agent-requests`. Owner endpoints use the opaque session returned by wallet sign-in. Responses are `no-store`; do not log bodies, cookies or callback queries. Global and principal rate limits apply. `POST /authorize` has its own budget per connection (60 decisions a minute by default) and does not spend the organization's management bucket, so one busy agent cannot deny the others.

| Endpoint | Authority | Behavior |
| --- | --- | --- |
| `POST /auth/challenge` | Public | `{address}` returns five-minute `{challenge_id,message,expires_at}` |
| `POST /auth/verify` | Public | `{challenge_id,signature}` returns one-hour `{token,owner,expires_at}`; one-use EIP-191 EOA signature |
| `GET /me`, `POST /auth/logout` | Owner | Read owner or delete current session |
| `POST /organization/session` | Organization key | Returns one-hour `{token,organization_id,expires_at}` for dashboard routes; checked against a disabled organization on every use |
| `POST /organization/logout` | Organization session | Delete current organization session |
| `GET /agents` | Owner | Latest 200 owner agents |
| `POST /agents/challenge` | Owner | `{name,description,endpoint,public_key}` returns metadata-bound challenge |
| `POST /agents` | Owner | `{challenge_id,signature}`; Ed25519 base64url signature creates registration |
| `POST /agents/:id/disable` | Owner | Permanently disable registration and future authorizations. The key can't be registered again |
| `GET /events`, `POST /events` | Organization | List or publish immutable event policy |
| `GET /events/:id` | Public | Invitation rules and organization display name |
| `POST /events/:id/close` | Organization | Stop new connections and future authorizations |
| `POST /connect-sessions` | Organization | Ten-minute PKCE request, described below |
| `GET /connect-sessions/:id` | Public | Preview event, fixed role and registered callback |
| `POST /connections` | Owner | `{agent_id,event_id,role,max_calls,consent:true,session_id?}` returns connection ID and optional callback |
| `POST /exchange` | Organization | `{code,code_verifier,redirect_uri}` returns one-hour token; code lasts 60 seconds and is single-use |
| `GET /owner/connections`, `GET /organization/connections` | Respective principal | Latest 200 grants, agent name/endpoint/public key, rules, usage and active status |
| `POST /owner/connections/:id/revoke`, `POST /organization/connections/:id/revoke` | Respective principal | Idempotent revocation checked before future decisions |
| `POST /owner/connections/:id/limit` | Owner | `{max_calls}` can only reduce total limit |
| `POST /owner/connections/:id/token` | Owner | Issue a credential to install in the agent, expiring within an hour |
| `POST /tokens/revoke` | Organization key | `{access_token}` deletes one connection token of this organization. Always `{ok:true}`; the connection and its other tokens stay |
| `POST /authorize` | Organization and connection token | Atomic permission/resource/expiry/revocation/quota check |
| `GET /owner/activity`, `GET /organization/activity` | Respective principal | Latest 200 scoped decisions, including denials |

Event input: `{name,description,kind,resource,expires_at,redirect_uri?,roles}`. Kind is `hackathon`, `task` or `event`. Roles contain `{name,permissions,max_calls}`; permission identifiers use `namespace:action`. Roles in a public invitation are **offered roles** that any consenting owner may select. Do not offer privileged organizer roles. An integration session fixes the offered role. Organization names are administrator-created labels, not verified legal identities.

Expiry must be within a year. Up to 12 roles and 20 permissions per role are accepted; call limits are 1–1,000,000. Callback URLs require HTTPS (loopback HTTP allowed locally), without credentials, queries or fragments. Matching is exact. Endpoints use the same URL constraints but are not fetched or certified during registration.

One agent can have one connection per event, including after revocation, preventing quota resets through repeated consent. A fresh integration session can reconnect an active grant using its same role and a limit no higher than the current limit; usage is retained. Publish a new event for a changed policy. A new agent key is a separate agent; this is not a per-person anti-abuse quota. Recovery, key transfer and re-enabling disabled agents are not supported.

## Organization integration

1. Keep your organization key on your server. Publish an event with its exact callback.
2. Generate separate random 32-byte verifier and state values, base64url-encoded. Bind them to the initiating browser in a short-lived HttpOnly cookie/server session.
3. POST `/connect-sessions` with `{event_id,role,redirect_uri,state,code_challenge,code_challenge_method:"S256"}`. The challenge is base64url(SHA-256(verifier)). Open the returned `connect_path` at your trusted Leash web origin in a popup or full-page redirect.
4. The owner chooses a registered agent and approves the exact policy. The callback carries only `code`, `state` and API issuer `iss`.
5. Validate state, issuer and browser binding. Exchange the code from your server using the verifier, registered callback and organization key. Keep the token out of URLs and browser JavaScript. It is scoped to one connection/organization, expires within an hour, and has no refresh token. When the user disconnects, POST `/tokens/revoke` with it.
6. Before each protected action POST `/authorize` with `{connection_id,access_token,action,resource}` and a unique `Idempotency-Key` (8–128 identifier characters). Enforce the actual operation only on a successful allow. Fail closed on errors or unavailable Leash. Never reuse the token as a GitHub/model credential.
7. Persist your action result against the returned decision/operation ID. The result is `{decision_id,allowed,reason,replay}`. Identical retries reuse the reservation; changed payloads conflict. A replay does not permit a second execution. Revocation/expiry overrides old allows. Already-started work needs a separate cancellation/recheck policy.

The sample portal implements this flow in `apps/sample-portal/src/app/connect`. Its protected resource returns a labeled demonstration response, not a qualification result. Owners may also use direct invitations and issue an agent credential in their workspace. Declining returns to the owner workspace without granting access.

## Setup and validation

Use existing Node 22, pnpm and PostgreSQL; no new provider or paid service is needed. Follow [API setup](../apps/api/README.md) for environment variables and signing-key generation. Package commands select their settings from the single root `.env`. Migrations require explicit `LEASH_MIGRATION_DATABASE_URL` and `LEASH_MIGRATION_DATABASE_SCHEMA`; normal API processes receive only the service `DATABASE_URL`/`DATABASE_SCHEMA`.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @leash/api db:migrate
pnpm --filter @leash/api organization:create "Event organizer"
pnpm dev:api
# Separate terminals:
pnpm dev:web
pnpm dev:portal
```

Keep the printed organization key secret. Open `/platform` on port 3000. The existing extension-wallet connection needs no provider subscription. `pnpm db:up` starts loopback Postgres for local use. Configure the optional portal through [the root environment example](../.env.example), using a callback of `<LEASH_PORTAL_URL>/connect/callback` and matching role/resource/action.

With an expendable local `TEST_DATABASE_URL`, run `pnpm check`, `pnpm test`, `pnpm test:smoke`, `node apps/web/test/platform-browser.mjs` and `node apps/web/test/live-frontend.mjs`. Browser tests can use `BROWSER_CHANNEL=msedge`. They exercise real PostgreSQL and cryptographic signatures with a test-only software wallet, not an installed extension or public-chain transaction.

## Compatibility and remaining work

Migration 0003 adds tables without converting existing request-scoped agents. Existing ENS/Bloxchain approval remains independent. Old builds fail migration readiness after upgrade; roll back using a compatible build retaining the ledger, not by deleting grants or history.

No hosted deployment, live wallet extension, new public identity, public-chain enforcement or sponsor acceptance is claimed. Smart-wallet signatures, organization self-service signup, automatic endpoint discovery, lost-key recovery, token refresh, approval webhooks, full OAuth/MCP compliance and model-token/cost telemetry are not implemented. Lists are capped at 200; pagination and archival require an operational follow-up. The API and worker processes delete expired challenges, owner and organization sessions, connection tokens, codes, connect sessions and old rate windows about once a minute, an hour after expiry; connections, events and decisions are kept. The example portal supports one pending connection per browser. Its disconnect revokes that browser's token in Leash and clears the cookie. The connection stays, and owner-issued tokens keep working until they expire; revoke the connection in Leash to stop all access.

## External key continuity

The [independent client](../apps/api/test/rotation-client.ts) uses only HTTP and Node built-ins. Run `pnpm exec vitest run apps/api/test/platform.test.ts packages/agent/test/runtime.test.ts` after building the workspace packages and configuring a disposable PostgreSQL database.

The test supplies a signed-in owner and two events in one workspace. The client checks the audience, owner, agent ID and key fingerprints before signing the key change. Neither signature works for both roles. A successful change keeps the agent ID, closes the first key interval and starts the second at the same instant. Old access remains denied after a fresh, explicitly approved connection to the second event. The original event's revoked grant stays revoked. Replaying the rotation or using the retired key for another rotation fails.

## Reviewing a historical research proof

Use [inspectHistoricalProof](../packages/agent/src/index.ts) offline with an archived job, a signed research proof, the trusted observation time in Unix milliseconds, the agent's key history and reviewed compromise periods. Obtain all pages of the owner-authorized agent history. Keep the observation time with the original evidence in a trusted archive. An expiry chosen by the signer cannot establish when a signature was observed.

Intervals use UTC ISO timestamps with milliseconds. Include the start and exclude the end. A null end leaves the interval open. Exactly one key must cover the observation. The verifier checks the original task and signature at that time, returns the issuing key ID and flags whether a supplied incident for that key covers the observation. Missing history, ambiguous matches, invalid times and changed evidence stop verification. A clear flag only describes the incident list supplied. Review affected evidence before relying on it.

The [local test](../apps/api/test/platform.test.ts) uses a PostgreSQL witness clock and a synthetic research result. The client independently verifies the signature against the returned public keys using Web Crypto. The [boundary tests](../packages/agent/test/runtime.test.ts) cover retirement, expiry, malformed history and compromise windows. This review grants no permission to execute a job. GitHub provider receipts, public chain records and recovery from a lost seed have separate trust requirements.
