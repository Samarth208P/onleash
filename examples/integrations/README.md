# Pair a local GitHub assistant

Use a trusted developer machine. Only the developer's PKCE example needs an organization API key. For an MCP assistant, skip to the scoped pairing section below. Never put this key in a prompt, repository or distributed client. This example assumes the API operator has enabled GitHub actions for your organization and installed the GitHub App on the target repository.

1. Run `pnpm build:packages` at the workspace root.
2. Register an event with resource `github:acme/docs`, callback `http://127.0.0.1:8744/callback` and a role granting `github:repo` with at least two calls. Substitute the installed repository throughout. Add `github:issue` or `github:comment` only if needed.
3. Set `ONLEASH_API` and `ONLEASH_WEB` to the API and dashboard origins. Set `ONLEASH_API_KEY`, `ONLEASH_EVENT_ID` and `ONLEASH_ROLE` in the local environment.
4. Run `node examples/integrations/pair.mjs`. Open the printed link within ten minutes. Check the requesting app, role, repository, permissions, expiry and quota before consenting. The loopback listener exchanges the single-use code using PKCE. It writes a new credential file under your home directory. Keep this file private and delete it after use. Pair again when the token expires, at most one hour later.
5. Replace FILE with the absolute credential path in `node --env-file=FILE examples/integrations/read.mjs acme/docs`. Add `--revoke` to revoke this token after a verified read and confirm a subsequent request returns HTTP 403.

## Local MCP

Use the owner dashboard to request a one-time pairing code for an active connection. Set ONLEASH_API and ONLEASH_PAIR_CODE locally and run `node examples/integrations/local.mjs` within 60 seconds. Remove the code from your environment. The resulting file holds a scoped credential for up to one hour. Use this file for FILE below. Remove expired files before re-pairing. This credential is separate from the organization integration above.

Configure the trusted MCP host to launch `node` with arguments `--env-file=FILE` and the absolute path to `packages/mcp/dist/index.js`. Supply only the `ONLEASH_API` origin through the host environment. Keep the organization key out of the MCP host. The pairing file supplies `ONLEASH_CONNECTION_ID` and `ONLEASH_ACCESS_TOKEN`.

Call `propose_github` with the following arguments. Reuse the key only for retries of the same request.

```json
{"idempotency_key":"docs-42-review-1","proposal":{"action":"github:comment","repo":"acme/docs","issue":42,"body":"The setup guide references Node 18. This package requires Node 22."}}
```

Only the owner dashboard can approve publication. The adapter appends a hidden operation ID to the Markdown for reconciliation. Issue reads omit the body and repository reads omit both issue and body. Check `action_status` with the returned `id`. Treat unknown and manual review as unresolved and avoid submitting a duplicate. The bridge offers no approval tools.

## Agent2Agent discovery

Run `node examples/integrations/task.mjs https://agent.example.com` with a trusted HTTPS origin to inspect declared skills. Pass an additional quoted text argument to submit a message and print the returned task or response. Verify agent control separately before sharing information. This example uses the official A2A client and does not send Onleash credentials.

## HTTP reference

See the [OpenAPI contract](../../docs/actions.openapi.yaml) for the receiving server and local bridge. Keep the same idempotency key when retrying an identical proposal. A 202 response only confirms acceptance. Poll the returned ID for a verified receipt.
