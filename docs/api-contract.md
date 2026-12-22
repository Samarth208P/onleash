# Backend API v1

Start with [organization setup](organization-quickstart.md). [Preview limits and support](support.md) cover workspace quotas, recovery and escalation. Route-specific request limits apply separately. Report suspected unauthorized access through [private security reporting](../SECURITY.md).

Owner: sam; consumers: djay. Runtime schemas in `packages/shared/src/index.ts` are authoritative. The server requires persistent PostgreSQL and signing configuration; real integrations are installed only when configured. Additive wallet-owned organizations, managed agents and durable research endpoints are specified in [connected workflows](connected-workflows.md). Qualification endpoints and separate chain approvals remain unchanged.

## Organizations and requests

Send `Authorization: Bearer <organization-key>` for all `/v1` routes. The `/v1/agent-requests` routes also accept a one-hour organization session from `POST /v1/platform/organization/session`, so a browser dashboard never holds the key; integrations should keep using the key. Each query is organization-scoped; a foreign ID or pagination cursor returns 404. Missing/invalid/disabled credentials return 401. Keys are generated locally by the admin CLI and hashed in storage. A shared PostgreSQL quota allows 60 authenticated operations/minute/organization; an additional process-local IP limit is 120/minute. 429 includes `Retry-After`. Trusted-proxy behavior must be explicitly designed before changing it.

`POST /v1/agent-requests` requires `Idempotency-Key` (8–128 ASCII letters/digits/`_.:-`). Reusing it with the same parsed input returns the same request and setup link; changed input returns 409. Keys are scoped to the organization. Example body:

```json
{
  "reference": "hackathon-team-7",
  "action": "provision",
  "checks": ["operator_consent", "github_access", "agent_wallet_control", "runtime", "sample_task", "ens_binding", "ens_resolution", "account_policy"],
  "resource_scope": { "repo": "organization/public-demo", "permissions": ["contents:read"] },
  "deadline": "REPLACE_WITH_FUTURE_ISO_8601_TIME",
  "webhook_url": "https://organizer.example/leash"
}
```

Deadline must be within 30 days. `template` defaults to `github-research-v1`; `test_id` defaults to `repo-summary-v1`. Unknown fields, duplicate/unknown checks, omitted consent and proof-of-personhood requests fail validation. `connect_existing` requires an `existing_agent` with `mode: connected`, HTTPS endpoint and an Ed25519 PEM public key, plus the `agent_control` check. Connected fields are declarations, not verification evidence.

Creation returns 201 only for the call that inserts the request; replays, including concurrent retries, return 200. Both return the `RequestView`, `setup_url`, and `setup_expires_at`. The setup capability expires after one hour or the deadline, whichever comes first. Only its hash is stored. A persistent setup secret reproduces the same capability for creation retries. Detail/list responses do not disclose setup tokens. Expired links currently require a new request; automatic link reissue is deferred.

`GET /v1/agent-requests?limit=25&before=<request-id>` returns `items` and `next_cursor`. The cursor is scoped to the organization. Limit is 1–100. `GET /v1/agent-requests/{id}` returns the latest view and `signed_result` when a finished run exists. Each view contains every check: omitted checks are `not_requested`. `failed_steps` names failed checks or `provision_agent`. Processing states are `participant_action_required`, `provisioning`, `completed`, `action_required`. Admission is the receiver's decision based on individual current outcomes.

`GET /v1/agent-requests/{id}/metrics` returns runtime metrics for the organization's own request (schema `runtimeMetricsSchema` in `packages/shared`). All durations are milliseconds and are `null` until measured.
- `participant_ms`: request created until the first check run was queued.
- `setup_ms`: from then until the agent record was stored.
- `health_check`: the latest `runtime` result, `latency_ms` and `observed_at`.
- `run_ms`: the latest completed run, queue wait included.
- `sample_task_ms`: the research job's own duration.
- `runs_completed`: completed runs so far.
- `cost`: `0` and `measured` for the managed runtime, which calls no model. For a connected existing agent it is `null` and `unknown`: Leash can't see that agent's costs and never takes self-reported values.

Metrics are computed from Leash's own records, are not signed, and are not evidence.

`POST /v1/agent-requests/{id}/refresh` requires a new `Idempotency-Key` and `{ "checks": ["runtime"] }`. Returns 202 with `request_id` and `run_id`. Repeating the key resumes that run; different content is 409. Only originally requested checks may be refreshed, one run may be active at a time, and expired requests cannot start new runs. Selected checks immediately become `pending`, hiding their earlier success until a new observation exists. Other observations retain their original timestamps. Resource creation remains keyed by request, never by refresh run.

## Participant capabilities

`GET /participant/{setupToken}` returns request scope, exact `consent_statement`, state and `remaining` actions. The statement includes organization/request, input digest, repository, checks and deadline. It does not authorize publication or transactions. Expired/unknown capabilities return the same 404. Token requests share a persisted limit of 30/minute/request. Bodies are capped at 32 KiB. Do not put capability URLs in access logs, analytics or referrers; responses use `no-store`/`no-referrer`.

| POST suffix | JSON body | Behavior |
| --- | --- | --- |
| `/consent` | `statement`, `signature`, `operator` (address) | Exact issued statement required. The API recovers the EIP-191 signer and requires it to equal the declared `operator` (any signature recovers *some* address, so the declared address is what binds it to the participant's wallet), stores the consent until the request deadline and returns `eip191_operator_signature` evidence (operator address, statement SHA-256). Refreshes rebuild the statement and verify the stored signature again; revoked or expired consent fails. Missing adapter: 503. |
| `/github-installed` | positive `installation_id`, opaque `state` | `state` is the web server's HMAC-signed *verified* state: it binds the request, the one-time nonce, the installation and the GitHub user the web server confirmed through OAuth. The API checks signature, expiry, request and installation, consumes the nonce (a replay fails), then requires an active installation on the repository owner with only Contents/Metadata read and a one-repository token that can read the repository. An installation ID alone is not accepted as proof. Missing GitHub configuration: 503. |
| `/wallet-challenge` | `address`, `role` | Issues one-use EIP-191 challenge for Sepolia. New challenge invalidates prior challenge of this kind. |
| `/wallet-verify` | `challenge_id`, `signature` | Atomically consumes the nonce before verification, including invalid attempts. Only `agent_wallet` satisfies `agent_wallet_control`; operator/payment proofs remain separate. |
| `/agent-challenge` | `{}` | Uses the existing agent's declared Ed25519 public key and endpoint. |
| `/agent-verify` | `challenge_id`, base64url `signature` | Requires both cryptographic verification and a configured endpoint verifier; missing endpoint verifier is `unavailable`. |

Challenges bind request, audience, chain, role, subject, endpoint and random nonce. They expire after five minutes. A successful control observation is valid for at most one hour. The API persists challenge use, wallet role and check outcomes; races cannot replace a newer challenge's result. Once initial processing starts, participant mutations close. Refreshing an interactive check requires an integration that can perform a fresh check; an old signature is never silently reissued as a fresh observation.

### Operator approvals and withdrawal

A valid setup capability can request separate approvals after operator consent, including after initial processing. Missing runtime configuration or a request without an agent endpoint cannot produce a preview.

| POST suffix | JSON body | Result |
| --- | --- | --- |
| `/approvals/{purpose}/preview` | `{}` | Returns `purpose`, `preview`, `typed_data` and `accepted`. The API builds each intent from the stored request and current operator. |
| `/approvals/{purpose}/accept` | `{signature}` | Requires the consenting operator's EIP-712 signature over the issued challenge. Returns `{accepted:true}`. Restart preview after expiration or a scope change. |
| `/revoke` | `{statement,signature}` | Requires the original operator's personal signature over the exact withdrawal statement. Returns `{revoked:true}` and closes this request. |

The allowed purposes are `publication` for requested `ens_binding` and `account_policy` for requested `account_policy`. Publication previews include the exact ERC-8004 public metadata, name owner, issuer, writer, destination contracts and expiry. Policy previews show the proposed account, role holders, receipt contract, selector, action bits and timelock. The operator command checks the proposed address against the factory prediction before execution. Approval acceptance never initiates a transaction. Signing requires an authorized wallet session and rechecks current consent. Read-only refreshes can use the signed historical scope after the short signing window expires.

The normal participant detail includes `revocation_statement`. After setup expires, `GET /participant/{setupToken}/revoke` provides just that statement up to the request deadline. Withdrawal stops future signatures, queued checks and queued webhook deliveries, and suppresses the current signed result. It cannot retract a downloaded report, an in-flight network operation, a published record or a previously granted on-chain permission. An on-chain change requires the relevant operator wallet. Start a new request to obtain fresh consent.

### Endpoint proof for connected agents

Serve a UTF-8 JSON document at `<declared-endpoint-path>/.well-known/leash-challenges/<challenge-id>` on the agent's public HTTPS origin. It must have content type `application/json`, at most 4096 bytes, and contain the matching `request_id`, `challenge_id` and base64url `signature`. Use a query-free endpoint. The API verifies the Ed25519 signature on the exact challenge, resolves and pins a public IP, and fetches the document without credentials or redirects. Delete expired proof files.

## Adapters and durable execution

Storage for these routes is migration `0002_participant_services.sql`: `consent_records`, `github_install_nonces` and `github_installations`. Installation tokens are never stored; they are minted per use and kept out of outcomes and logs.

`apps/api/src/adapters.ts` defines the integration boundary. `src/integrations.ts` is the one runtime wiring point. `provisionAgent` receives a stable `requestId:provision` operation ID. Check operations receive `runId:checkName`. Adapters must be idempotent/reconcilable, honor the abort signal, bound output and omit credentials/private logs. Successful outcomes need a matching check-specific result, method, observation time and evidence. Errors become explicit unavailable outcomes; independent checks remain visible. Fresh consent failures prevent later checks from using the old consent snapshot.

A consent verifier error, timeout or missing adapter makes that run's consent unavailable and blocks its remaining checks, including after worker recovery. It does not overwrite the last stored consent decision. A new refresh with `operator_consent` can retry while the stored consent is still verified and unexpired. Only verified or failed consent observations replace that decision; actual revocation and expiry still block later runs. Signed results keep the unavailable outcome until a fresh observation replaces it. This fix does not automatically restore requests whose stored consent was already overwritten by an older server.

Workers claim PostgreSQL jobs using `SKIP LOCKED`, a 60-second lease and random fencing token. Completed steps/outcomes survive reconnects. Each provider call is bounded to 15 seconds; SQL writes verify the lease. Expired leases are reclaimed; abandoned runs are limited to five attempts before remaining checks become unavailable. Provisioning after an external write but before the local commit requires the provider to reconcile by operation ID. On-chain helpers use a separate signed-transaction journal for this reason.

Result completion and webhook creation commit together. No in-memory-only queue is used. Operators should inspect dead outbox entries and failed steps; a queue dashboard/metrics endpoint, backup policy and retention scheduler remain follow-up work before a large deployment.

## Signatures and webhooks

`GET /.well-known/leash-keys` returns an Ed25519 JWKS. The result envelope is `{version:"1", algorithm:"Ed25519", key_id, payload, signature}`. `payload` is base64url UTF-8 JSON. The signed bytes are exactly `leash.v1.Ed25519.<key_id>.<payload>`; signature is base64url. Key IDs are SHA-256 fingerprints of DER SPKI. Verification must not reconstruct/reorder JSON.

Result payload includes request/organization/reference, agent, every check and timestamp, `run_id`, `latest_run_id`, `issued_at`, `expires_at`, state and `failed_steps`. Result lifetime is at most one hour, capped by the request deadline and observation expiries. A signature is historical evidence, not continuing authorization. `verifyResult` checks trusted JWKS, expected organization/request, expiry, observation age (five-minute default), consent and the receiver's required checks. Receivers decide their freshness threshold and must not accept `unavailable` as success.

The sample receiver allows a previously verified interactive agent-wallet challenge through its signed expiry, capped at one hour from the original observation. A refresh carries that proof forward unchanged. All other required checks retain the receiver's five-minute observation limit.

Before admission, submit `request_id`, `run_id` and the envelope's `signature` to `POST /v1/result-status`. The response contains only `current`. The supplied signature must match the latest completed signed run, the report and request must still be valid, and the organization and consent must remain active. An old run, withdrawal or unknown signature yields `false`. The receiving portal also verifies the report locally against the configured issuer's public keys and checks live identity, account restrictions and the matching research receipt before returning its eligibility decision.

Webhooks POST another signed envelope whose payload contains `delivery_id`, `request_id`, `organization_id`, `created_at` and the signed `result`. `Leash-Delivery-Id` repeats the signed delivery ID; trust the signed value. Verify both envelopes, compare audience/request and deduplicate delivery IDs in the receiver's database. A 2xx acknowledges delivery. Network failures, 408/425/429/5xx retry up to eight automatic attempts with exponential backoff and jitter; other statuses, including redirects, are terminal. Every retry sends identical bytes and the same delivery ID. A crash after send and before acknowledgement may deliver twice.

Owners, admins and integration keys with qualification management access can use `GET /v1/webhook-deliveries/dead` with optional `limit` (1–100, default 25) and `before` (previous page's `next_cursor`). Each item contains delivery, request and run IDs, creation time, attempt count, last HTTP status and `retried_at`. The response omits receiver URLs and envelopes.

After checking the receiver for an existing effect, send `POST /v1/webhook-deliveries/{delivery_id}/retry` with exactly `{"confirm":true}`. A 202 queues one extra attempt using the original signed bytes, ID and destination. Cross-workspace IDs return 404. A 409 means the delivery is ineligible, already queued or previously retried. Manual recovery requires active consent and a current, unexpired signed report. A failed recovery or abandoned recovery lease stays dead without another send.

Webhook delivery allows public HTTPS hostnames on port 443 only. Every DNS address must be globally routable; the selected address is pinned to the TLS connection with the original SNI/Host. Redirects, private/link-local/loopback/mapped addresses and response-body buffering are disabled. DNS and connection timeouts are bounded. Service deployments should additionally enforce an egress firewall.

## Reusable platform extension

The additive `/v1/platform` contract is specified in [agent platform](agent-platform.md). It introduces owner sessions, reusable agent registrations, event role policies, consent grants, PKCE connection handoffs and authorization usage. Existing onboarding results do not automatically create platform grants or vice versa.

### Workspace and action boundaries

All paths below are relative to `/v1/platform`. Use a bearer credential appropriate to the operation. The [shared examples](../packages/shared/test/platform-fixtures.ts) supply synthetic valid and invalid bodies to [API parser tests](../apps/api/test/platform-contract.test.ts). The [web tests](../apps/web/test/action-reviews.test.ts) also check the forwarding audience. A valid body alone gives no permission.

| POST path | Authority and body | Effect |
| --- | --- | --- |
| `/organizations` | Fresh personal session, name only | 201 returns organization ID, name and one-time key. Store the key securely. The creator becomes owner. |
| `/organizations/:id/github/activate` | Authorized owner or admin, review UUID, numeric repository ID and explicit issues and comments flags | Binds one verified repository. Comments require issue access. The callback records setup only. Verification and review must precede selection by the same actor in the same workspace. |
| `/actions` | Integration credential, connection ID and access token, repo and action. Issue reads need an issue number. Comments also need exact text. | 202 returns an action. Permitted reads start approved. Comments await the agent owner's decision. A proposal alone never proves publication. |
| `/actions/:id/decision` | Personal session of the agent owner, current digest and approve or reject | Decides one pending proposal. A stale digest or competing decision returns 409. Refresh the action before continuing. |
| `/owner/action-reviews/:id` | Agent owner, outcome and 1–1,000 characters of trimmed evidence | Records a manual review for that action. Inconclusive keeps the review open. Confirmed and not_found close it. Recording evidence never dispatches another comment. |

Send an `Idempotency-Key` of 8–128 letters, digits, dots, underscores, colons or hyphens with each proposal. Reuse the original key and exact inputs after a lost response. Changed inputs conflict. The paired MCP endpoint requires its own matching credential. The browser owner proxy accepts decisions and reviews but refuses integration proposals. Check active grants and installation permissions again at dispatch. For 429 pending limits, resolve outstanding work first. For a capacity pause, wait before submitting new work. Review uncertain outcomes through `GET /owner/action-reviews` before taking any further action.

### Owner notifications

Use the personal owner session for `GET /v1/platform/owner/action-reviews?summary=true`. The uncached response contains only two integer counts. Pending counts unexpired requests awaiting a decision. Unresolved counts unknown and manual-review actions without a conclusive review. An inconclusive observation keeps the notice open. The summary cannot be combined with paging or closed history. Workspace credentials cannot access it. The summary has a separate limit of 12 reads per owner per minute so polling cannot consume the interactive allowance.

The pending list at `GET /v1/platform/actions?status=pending` orders unexpired items by nearest expiry, breaking ties by action ID. Pass the returned cursor with the same filter. The all-outcomes view keeps reverse chronological order.

The owner workspace refreshes counts on navigation, after decisions and reviews, and every 30 seconds while visible. Links open the authorized approval or review list. Recheck details before acting because counts can change between requests.

## Request-bound team roster

New requests with `team_membership` require `roster: { members: ["0x…"] }`; supplying a roster without that check is rejected. Accept 1–500 syntactically valid Ethereum addresses, reject duplicates case-insensitively, normalize to lowercase and sort before the immutable input digest. The 32 KB request limit remains. Consent binds the roster through that digest. Refresh uses current request-bound consent and the same roster; revoked, expired or foreign consent cannot pass. Results contain the consenting operator and `roster_sha256` (SHA-256 of JSON of the sorted lowercase list), never the member list. Existing stored requests without rosters remain readable and return unavailable for membership.
