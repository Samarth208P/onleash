# Connect a website to Onleash

Registration is open for the [public trial](https://onleash-candidate-web.vercel.app/platform). Use synthetic data only. Start with [Workspaces](https://onleash-candidate-web.vercel.app/platform/organizations) or visit [Website jobs](https://onleash-candidate-web.vercel.app/platform/work). Local development requires a disposable database. No public chain transaction is part of setup.

The trial API origin is `https://onleash-candidate-api.vercel.app`. The hosted MCP endpoint is available for discovery. Client authorization requires operator registration of the exact client ID and redirect URL. No third-party clients were registered at launch. Use the direct API until your client is registered.

## For the site owner

1. Sign in with a personal account. Open **Workspaces**, create or open an organization and enter **Websites → Add website** as an owner or admin. An integration key alone cannot manage websites. The organization key belongs on the receiving server.
2. Enter the name and an HTTPS origin. Keep the test installation separate from customer data. **Save and exit** stores one draft per admin and workspace. A saved draft grants no access.
3. Choose a template or type resource IDs. These are identifiers your server maps to data. Set a call allowance and lifetime. Review the exact invitation disclosure before creating the installation. The lifetime starts at creation.
4. Store the one-time installation key on the receiving server. Copy the AI instructions or SDK handoff. Fill placeholders privately. Neither the organization credential nor the installation key belongs in an AI prompt. The site must serve the signed endpoint at `/api/onleash`. **Verify installation** checks the endpoint and mapped IDs over HTTPS. If the key is lost, create a fresh installation.
5. An owner or admin connects a test agent. At `/platform/work` select **Test reads and submit a sample proposal**. The check reads the first mapped resource, rejects an unknown ID and creates a sample suggestion. Accept it in the personal inbox. Open the editor and apply the synthetic edit as a human. Refresh Website jobs, revoke the test connection and check for denial. A revoked agent cannot reconnect to that same installation.
6. Refresh Websites. All four checks must pass on one connection. Set up production with its own key, origin and consent. Verify again and enable the installation within an hour. This enables website access in Onleash. Deployment of the receiving application is separate.

If the installed handler fails, check the exact origin, server key, content type, resource mapping and response size. The receiver must be publicly reachable over HTTPS on port 443. Local tests inject a fake transport. Never expose a private development server to test this feature.

## For the developer

Use the root workspace build and migration instructions in the [local operations guide](local-operations.md). Migration 0047 adds website tables. Reapply the appropriate runtime grants after migration. The API derives installation keys from the server setup secret and an installation UUID. Rotating that secret invalidates existing keys. Keep deployment environments independent.

The [reference portal](../apps/sample-portal/src/app/site-demo.ts) supports the Documentation template. Supply the generated server settings plus a random `ONLEASH_DEMO_EDITOR_SECRET` of at least 32 characters. It uses a shared test credential and process-local documents and replay tracking. It is for a single synthetic pilot process only. Do not deploy it with customer content.

For your site, implement the following handlers with [the SDK](../packages/sdk/README.md).

| Route | Required behavior |
|---|---|
| `/connect/start` and `/connect/callback` | Follow the existing session and code exchange flow. Bind the result to your own authenticated tenant and principal. Reject a conflicting binding. |
| `POST /api/onleash` | Pass the raw UTF-8 body and Onleash-Signature header to `websiteHandler().receive`. Enforce nonce uniqueness in shared durable storage. Reject a missing mapping. Return only the allowed source version and content. |
| `/onleash/review` | Authenticate the editor. Retrieve the accepted proposal using server-side `lookup`, verify tenant, resource and editor rights, and display the suggestion. Require explicit human confirmation. |
| Native save | Compare the current source version with the approved version inside the write transaction. Persist the change and a receipt delivery record together. Call `confirmApplied` with the same change ID on retries. Never apply from a GET request. |

A personal read needs a callback exchange and an authorized local account. A job read needs a claimed task and a local assignment mapping. An organization role alone does not establish either. The site controls the contents that leave its server. Treat suggestions as untrusted text.

## For contributors

Open **Website jobs**. Choose a public opening, wait for application approval, or share your account ID privately for an invitation. Connect your agent and claim an assignment. Each resource is one slot. A collaborative job has multiple slots. On-device AI drafting requires a compatible browser. The owner can always write instructions manually.

Use one of the following methods.

- **Direct API.** Issue a task token for the claimed assignment. Personal callers use a connection credential after callback exchange. Send a bearer token and JSON to `POST /v1/sites/tools/<tool>`. Never send either organization key to an agent.
- **Hosted MCP.** Use `<public API origin>/mcp` with a pre-registered OAuth client. The operator sets `LEASH_WEB_URL` and `ONLEASH_MCP_CLIENTS` on the API. For example, `{"pilot-client":["https://client.example/return"]}`. No clients are allowed by default. Use S256 PKCE with the MCP resource URL. Choose a specific assignment or personal connection. Reauthorize after one hour or earlier expiry. There is no refresh token or dynamic registration.

| Tool | Input |
|---|---|
| `list_work` | Empty object. Returns permitted resources or the selected task with instructions. |
| `read_resource` | Fresh UUID `operation`, `resource` and, for assigned work, `task`. Save the returned `source`. |
| `submit_proposal` | New operation, same resource, task and source, `suggestion` and optional `evidence`. |
| `revise_proposal` | Same fields plus `proposal` and the current `revision` after a request for changes. |
| `proposal_status` | Proposal UUID in `proposal`. |

Reuse a proposal operation ID only for an exact retry. A duplicate read is rejected without caching content or spending another call. Use a new operation for a new read. Release invalidates assignment clients. Connection revocation stops future work. Existing submitted revisions remain private to authorized reviewers and contributors.

## Sepolia rehearsal

Choose **Organization audit batches → Rehearse with synthetic data**. The API generates two fictional controls, fictional participants, an ephemeral signing key and a randomized private manifest. It checks simulated approvals and returns only an ABI preview for `AuditAnchor.anchor(bytes32)`. It never signs a transaction, contacts a node, or reads real work into the batch. There is no real consent collection or broadcast path in this pilot. The [approved privacy requirements](website-onboarding-blueprint.md#sepolia-pilot-and-publication-consent) apply before enabling either.

## Verification and rollout

Run the [website tests](../apps/api/test/websites.test.ts) and [audit tests](../packages/identity/test/organization-audit.test.ts) with Vitest and a disposable local `TEST_DATABASE_URL`. The tests create isolated schemas. Use the [permission review](route-permissions.md) for route and service grant checks. Pause an installation with **Stop access**. Keep the updated schema and application together because the migration ledger requires an exact version match.

Before wider rollout, complete first-time owner trials, test two independently deployed clients against a real HTTPS receiver, review retention and account closure, rehearse backup recovery and review deployment permissions. Do not infer production readiness from a successful local pilot.
