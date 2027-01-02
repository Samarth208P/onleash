# API permission review

Run `pnpm exec vitest run apps/api/test/route-permissions.test.ts` with `TEST_DATABASE_URL` pointing at disposable PostgreSQL. Without that variable only the inventory check runs. Add one row per new operation and a denial fixture before merging changes.

The [route tests](../apps/api/test/route-permissions.test.ts) compare this table with every method and path registered by the API, including plugins and loop-generated handlers. Fastify adds HEAD for GET. These use the same handler. The browser and managed runtime have separate trust boundaries in the [threat model](architecture/threat-model.md).

## Reading the matrix

- Account means a personal owner session. Agent owner additionally restricts the resource to that account. Fresh requires recent proof. Workspace ownership alone cannot approve an agent action.
- Key means the issuing organization's API key. Manager includes the owner, admin and integration principals. Reader adds members. With [custom roles](connected-workflows.md#custom-member-roles) enabled, members can also receive specific manager operations. Activity access covers connections, activity, jobs and action lookups. Event management covers event creation and closure. Connection revocation requires its own grant plus activity access. All other manager operations, including usage trends and qualification, remain excluded. The [workspace policy](../apps/api/src/workspace-policy.ts) distinguishes delegated sessions from integration keys. Team, ownership and installation management use personal sessions.
- The last column names a negative case run for each protected row. Anonymous requests lack the bearer credential. Dual-use login routes receive a linking request. Setup and unknown-id use well-formed absent capabilities. Challenge and code use unknown one-time credentials. MCP omits the matching bearer. Unsigned omits the webhook signature. Signature checks for a negative status rather than a rejection. Public routes intentionally issue no privileged data.
- These probes verify the outer access boundary. They do not prove every permitted role or every resource binding. See [tenant isolation](tenant-isolation.md), [role tests](../apps/api/test/workspace-policy.test.ts), [recovery](../apps/api/test/recovery.test.ts), [pairing](../apps/api/test/mcp-pairing.test.ts) and [participant tests](../apps/api/test/api.test.ts) for authenticated denial cases. Independent review and deployed grants remain open.

| Method and path | Principal | Resource or constraint | Probe |
| --- | --- | --- | --- |
| `GET /.well-known/leash-keys` | Public | Service metadata or public keys | public |
| `GET /.well-known/oauth-authorization-server` | Public | Hosted MCP authorization metadata | public |
| `GET /.well-known/oauth-protected-resource/mcp` | Public | Hosted MCP resource metadata | public |
| `GET /oauth/authorize` | Registered client | Exact callback, audience and PKCE | malformed |
| `POST /oauth/token` | Registered client | One-time code and verifier | malformed |
| `GET /mcp` | None | Streaming GET disabled | unsupported |
| `POST /mcp` | Hosted MCP token | Single connection and optional assignment | anonymous |
| `POST /v1/platform/websites/consent` | Agent owner | Grant a registered client access to one scope | anonymous |
| `POST /v1/platform/websites/manage` | Human workspace owner or admin | Website setup, assignment, review and synthetic rehearsal | anonymous |
| `POST /v1/platform/websites/mine` | Account | Job discovery, own connections, personal review and assignment tokens | anonymous |
| `POST /v1/sites/tools/:tool` | Agent token | Scoped read, proposal, revision or status | anonymous |
| `POST /v1/sites/native` | Website signature | Accepted revision lookup or application receipt | unsigned |
| `GET /health` | Public | Service metadata or public keys | public |
| `GET /participant/:setupToken/revoke` | Setup holder | Request through deadline, signature for withdrawal | setup |
| `GET /participant/:setupToken` | Setup holder | Single active request, additional proofs for acceptance | setup |
| `GET /ready` | Public | Service metadata or public keys | public |
| `GET /v1/agent-requests/:requestId/metrics` | Manager | Workspace qualification requests and reports | anonymous |
| `GET /v1/agent-requests/:requestId` | Manager | Workspace qualification requests and reports | anonymous |
| `GET /v1/agent-requests` | Manager | Workspace qualification requests and reports | anonymous |
| `GET /v1/platform/actions/:id` | Manager | Workspace action | anonymous |
| `GET /v1/platform/actions` | Agent owner | Own actions, decisions and review evidence | anonymous |
| `GET /v1/platform/agents/:id/activity` | Agent owner | Single agent, history, exports and lifecycle | anonymous |
| `GET /v1/platform/agents/:id/audit` | Agent owner | Single agent, history, exports and lifecycle | anonymous |
| `GET /v1/platform/agents/:id/export-parts` | Agent owner | Single agent, history, exports and lifecycle | anonymous |
| `GET /v1/platform/agents/:id/export` | Agent owner | Single agent, history, exports and lifecycle | anonymous |
| `GET /v1/platform/agents/:id/metrics` | Agent owner | Single agent, history, exports and lifecycle | anonymous |
| `GET /v1/platform/agents/:id` | Agent owner | Own registry, external registration proof or managed agent | anonymous |
| `GET /v1/platform/agents` | Account | Own registry, external registration proof or managed agent | anonymous |
| `GET /v1/platform/auth/sessions` | Account | Own profile and personal sessions | anonymous |
| `GET /v1/platform/capabilities` | Public | Service metadata or public keys | public |
| `GET /v1/platform/connect-sessions/:id` | Invitation holder | Event or live handoff preview by ID | unknown-id |
| `GET /v1/platform/events/:id` | Invitation holder | Event or live handoff preview by ID | unknown-id |
| `GET /v1/platform/events` | Reader | Workspace context, usage limited to managers and integrations | anonymous |
| `GET /v1/platform/jobs/:id` | Manager | Workspace jobs | anonymous |
| `GET /v1/platform/jobs` | Manager | Workspace jobs | anonymous |
| `GET /v1/platform/mcp/actions/:id` | MCP client | Own token or matching action | mcp |
| `GET /v1/platform/me` | Account | Own profile and personal sessions | anonymous |
| `GET /v1/platform/organization/activity` | Manager | Workspace grants and activity | anonymous |
| `GET /v1/platform/organization/connections` | Manager | Workspace grants and activity | anonymous |
| `GET /v1/platform/organization/context` | Reader | Current workspace and its events | anonymous |
| `GET /v1/platform/organization/usage-trends` | Manager | Current workspace only, daily execution totals when enabled | anonymous |
| `GET /v1/platform/organizations/:id/team` | Personal owner/admin | Own team and history, archived history for owner | anonymous |
| `GET /v1/platform/organizations` | Account | Membership list and new owned workspace | anonymous |
| `GET /v1/platform/owner/action-reviews` | Agent owner | Own actions, decisions and review evidence | anonymous |
| `GET /v1/platform/owner/actions` | Agent owner | Own actions, decisions and review evidence | anonymous |
| `GET /v1/platform/owner/activity` | Agent owner | Personal activity | anonymous |
| `GET /v1/platform/owner/connections` | Agent owner | Own grants, limits and scoped credentials | anonymous |
| `GET /v1/platform/owner/jobs` | Agent owner | Own research jobs | anonymous |
| `GET /v1/platform/receipts/:id` | Agent owner | Own action receipt | anonymous |
| `GET /v1/webhook-deliveries/dead` | Manager | Workspace dead deliveries and retry | anonymous |
| `POST /participant/:setupToken/agent-challenge` | Setup holder | Single active request, additional proofs for acceptance | setup |
| `POST /participant/:setupToken/agent-verify` | Setup holder | Single active request, additional proofs for acceptance | setup |
| `POST /participant/:setupToken/approvals/:purpose/accept` | Setup holder | Single active request, additional proofs for acceptance | setup |
| `POST /participant/:setupToken/approvals/:purpose/preview` | Setup holder | Single active request, additional proofs for acceptance | setup |
| `POST /participant/:setupToken/consent` | Setup holder | Single active request, additional proofs for acceptance | setup |
| `POST /participant/:setupToken/github-installed` | Setup holder | Single active request, additional proofs for acceptance | setup |
| `POST /participant/:setupToken/revoke` | Setup holder | Request through deadline, signature for withdrawal | setup |
| `POST /participant/:setupToken/wallet-challenge` | Setup holder | Single active request, additional proofs for acceptance | setup |
| `POST /participant/:setupToken/wallet-verify` | Setup holder | Single active request, additional proofs for acceptance | setup |
| `POST /v1/agent-requests/:requestId/refresh` | Manager | Workspace qualification requests and reports | anonymous |
| `POST /v1/agent-requests` | Manager | Workspace qualification requests and reports | anonymous |
| `POST /v1/platform/actions/:id/decision` | Agent owner | Own actions, decisions and review evidence | anonymous |
| `POST /v1/platform/actions` | Key plus grant token | Matching grant and operation | anonymous |
| `POST /v1/platform/agents/:id/disable` | Agent owner | Single agent, history, exports and lifecycle | anonymous |
| `POST /v1/platform/agents/:id/keys/challenge` | Agent owner | Key continuity for owned agent | anonymous |
| `POST /v1/platform/agents/:id/keys/managed` | Agent owner | Key continuity for owned agent | anonymous |
| `POST /v1/platform/agents/:id/keys/rotate` | Agent owner | Key continuity for owned agent | anonymous |
| `POST /v1/platform/agents/:id/pause` | Agent owner | Single agent, history, exports and lifecycle | anonymous |
| `POST /v1/platform/agents/:id/resume` | Agent owner | Single agent, history, exports and lifecycle | anonymous |
| `POST /v1/platform/agents/challenge` | Account | Own registry, external registration proof or managed agent | anonymous |
| `POST /v1/platform/agents/managed` | Account | Own registry, external registration proof or managed agent | anonymous |
| `POST /v1/platform/agents` | Account | Own registry, external registration proof or managed agent | anonymous |
| `POST /v1/platform/auth/challenge` | Public login or fresh account | Link another identity to the current account | anonymous |
| `POST /v1/platform/auth/github/start` | Public login or fresh account | Link another identity to the current account | anonymous |
| `POST /v1/platform/auth/github/verify` | GitHub claimant | One-use state, verifier and provider proof | challenge |
| `POST /v1/platform/auth/logout` | Account | Own profile and personal sessions | anonymous |
| `POST /v1/platform/auth/passkeys/enroll/finish` | Fresh account | Own passkeys and enrollment challenges | anonymous |
| `POST /v1/platform/auth/passkeys/enroll/start` | Fresh account | Own passkeys and enrollment challenges | anonymous |
| `POST /v1/platform/auth/passkeys/list` | Fresh account | Own passkeys and enrollment challenges | anonymous |
| `POST /v1/platform/auth/passkeys/login/finish` | Passkey holder | Live challenge and enrolled credential | challenge |
| `POST /v1/platform/auth/passkeys/login/start` | Public | Passkey sign-in challenge | public |
| `POST /v1/platform/auth/passkeys/remove` | Fresh account | Own passkeys and enrollment challenges | anonymous |
| `POST /v1/platform/auth/sessions/revoke-all` | Account | Own profile and personal sessions | anonymous |
| `POST /v1/platform/auth/delete-account` | Fresh account with enrolled proof | Delete own account after ownership checks | anonymous |
| `POST /v1/platform/auth/profile-export` | Fresh account | Download own account profile and workspace roles | anonymous |
| `POST /v1/platform/auth/recovery` | Fresh account via a different enrolled method | Disable lost identity and revoke own sessions | anonymous |
| `POST /v1/platform/auth/sessions/revoke` | Account | Own profile and personal sessions | anonymous |
| `POST /v1/platform/auth/verify` | Wallet holder | Live challenge and owner signature | challenge |
| `POST /v1/platform/authorize` | Key plus grant token | Matching grant and operation | anonymous |
| `POST /v1/platform/connect-sessions` | Key | Own event and registered callback | anonymous |
| `POST /v1/platform/connections` | Agent owner | Own agent and explicit event consent | anonymous |
| `POST /v1/platform/events/:id/close` | Manager | Own event policy and closure | anonymous |
| `POST /v1/platform/events` | Manager | Own event policy and closure | anonymous |
| `POST /v1/platform/exchange` | Key plus code and verifier | Bound callback exchange | anonymous |
| `POST /v1/platform/github/webhook` | Signed GitHub delivery | Configured App events | unsigned |
| `POST /v1/platform/jobs/:id/result` | Key plus grant token | Authorized job or result | anonymous |
| `POST /v1/platform/jobs` | Key plus grant token | Authorized job or result | anonymous |
| `POST /v1/platform/mcp/actions` | MCP client | Bound grant and matching bearer | mcp |
| `POST /v1/platform/mcp/exchange` | Pairing code holder | One live connection | code |
| `POST /v1/platform/mcp/revoke` | MCP client | Own token or matching action | mcp |
| `POST /v1/platform/organization/connections/:id/revoke` | Manager | Workspace grants and activity | anonymous |
| `POST /v1/platform/organization/logout` | Dashboard token | Presented workspace session only | anonymous |
| `POST /v1/platform/organization/notifications` | Personal workspace owner | Opt into or unsubscribe from a daily limit alert | anonymous |
| `POST /v1/platform/organization/session` | Key | Integration session for issuing workspace | anonymous |
| `POST /v1/platform/organizations/:id/github/activate` | Personal owner/admin | Workspace installation and actor-bound setup | anonymous |
| `POST /v1/platform/organizations/:id/github/callback` | Personal owner/admin | Workspace installation and actor-bound setup | anonymous |
| `POST /v1/platform/organizations/:id/github/review` | Personal owner/admin | Workspace installation and actor-bound setup | anonymous |
| `POST /v1/platform/organizations/:id/github/setup` | Personal owner/admin | Workspace installation and actor-bound setup | anonymous |
| `POST /v1/platform/organizations/:id/github/verify` | Personal owner/admin | Workspace installation and actor-bound setup | anonymous |
| `POST /v1/platform/organizations/:id/key` | Fresh workspace owner | Own key, name or archive decision | anonymous |
| `POST /v1/platform/organizations/:id/session` | Personal member including owner/admin | Own delegated workspace session | anonymous |
| `POST /v1/platform/organizations/:id/settings` | Fresh workspace owner | Own key, name or archive decision | anonymous |
| `POST /v1/platform/organizations/:id/team` | Personal owner/admin or invitee | Team changes, admin changes by owner, recipient preview/accept | anonymous |
| `POST /v1/platform/organizations/:id/transfer` | Workspace owner or nominated member | Ownership handoff with fresh proof | anonymous |
| `POST /v1/platform/organizations` | Account | Membership list and new owned workspace | anonymous |
| `POST /v1/platform/owner/action-reviews/:id` | Agent owner | Own actions, decisions and review evidence | anonymous |
| `POST /v1/platform/owner/actions/:id/approve` | Agent owner | Own actions, decisions and review evidence | anonymous |
| `POST /v1/platform/owner/actions/:id/reject` | Agent owner | Own actions, decisions and review evidence | anonymous |
| `POST /v1/platform/owner/connections/:id/limit` | Agent owner | Own grants, limits and scoped credentials | anonymous |
| `POST /v1/platform/owner/connections/:id/mcp-pair` | Agent owner | Own grants, limits and scoped credentials | anonymous |
| `POST /v1/platform/owner/connections/:id/revoke` | Agent owner | Own grants, limits and scoped credentials | anonymous |
| `POST /v1/platform/owner/connections/:id/token` | Agent owner | Own grants, limits and scoped credentials | anonymous |
| `POST /v1/platform/owner/jobs/:id/cancel` | Agent owner | Own research jobs | anonymous |
| `POST /v1/platform/owner/pause` | Agent owner | Own agents | anonymous |
| `POST /v1/platform/tokens/revoke` | Key | Token in issuing workspace | anonymous |
| `POST /v1/result-status` | Envelope holder | Latest signed result status only | signature |
| `POST /v1/webhook-deliveries/:id/retry` | Manager | Workspace dead deliveries and retry | anonymous |
