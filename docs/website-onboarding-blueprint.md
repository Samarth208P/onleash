# Onleash website onboarding and agent work

An owner should be able to explain what an agent can read, see a real proposal arrive, and prove access stops before opening the site to customers. A customer brings a personal agent. A contributor takes an assignment. Both submit suggestions for a human to review in Onleash and apply on the original site.

## Product decisions

| At launch | Later |
|---|---|
| Guided website setup, developer SDK and AI coding assistant instructions | No-code connectors for supported products |
| Manual permissions and editable templates | API import and AI discovery with owner confirmation |
| Personal agents and organization jobs | Automatic matching |
| Public, invitation or application access | Autonomous coordination |
| Exclusive and collaborative assignments, manual or AI-assisted planning | Browser automation |
| Direct API and hosted MCP only for website integrations | No local website MCP installation planned |
| Read approved resources, submit and revise proposals, review in Onleash, apply on the site | Production edits by agents remain excluded |

The following designs and launch targets are proposals for review. Keep the existing GitHub and event workflows compatible. Confirm the pilot with a documentation site because a suggested edit is easy to inspect and a changed source page is easy to detect.

## Understand the setup problem

The [trial report](quickstart-trial-2026-12-29.md) shows one scripted allow and deny cycle. It does not measure first-time owner success. The [current guide](organization-quickstart.md) asks owners to publish fixed event rules and developers to configure a callback. A confusing label is one hypothesis. Losing context between the owner and developer or assuming consent means work has run could also explain failure.

**Discovery.** Observe five owner and developer pairs attempting the existing flow with synthetic data. Include first-time owners and people who previously stopped. Ask them to show their last integration and then set up read access to one guide, explain the scope, and stop access. Record first wrong turn, time spent waiting for another person, help requests and whether they can show a denied read. Separate behavior from interpretation.

**Design question.** How can the owner verify that an agent can suggest a correction to one guide without being able to publish it?

**Compare three ideas.** Test a renamed event form as a low-cost baseline, a guided setup with a customer consent preview, and a reusable developer handoff that resumes at the right step. Combine the last two if owners can explain the scope and developers can finish without asking for secrets in chat. If terminology alone solves navigation, keep the existing workspace shell.

**Prototype and test.** First test sketches with five fresh owners, then a clickable flow with five owner and developer pairs and separate agent owners. Include a wrong callback, an unimplemented permission, a stale edit and a revoked assignment. Ask people to complete the tasks without hints. If two participants stumble at the same step, revise and retest it. Any mistaken belief that Accept publishes a change blocks release.

## What the owner sees

Keep one resumable setup per site and environment. Existing owners can select a workspace. Show the next incomplete check, who can resolve it and the last successful check. Keep technical details expandable.

| Screen | Main action and evidence | Recovery |
|---|---|---|
| 1 · Organization | Create or select a workspace. Show who can configure it. | Return to the draft after sign-in. Explain missing rights. |
| 2 · Add website | Enter name and origin. Suggest callback and native review paths. Verify control with a one-time challenge at the registered origin. | Show expected and observed origin. Keep test and live settings separate. |
| 3 · Permissions | Pick a template or start empty. Choose readable resources, proposal types, call limits and expiry. Preview the exact owner consent. | Mark unmapped operations unavailable. Changes to published scope create a new version requiring fresh consent. |
| 4 · Integrate | Choose AI assistant or developer SDK. Generate the same configuration, handler checklist and tests. Copy a handoff without secrets. | Show which handler is missing. Authorized developers retrieve secrets separately on the server. |
| 5 · Test | Connect a test agent, read one allowed page, deny a second, submit a correction, review it, open the test editor, revoke and retry. | Identify the failing step and allow retry. After revocation create a fresh disposable grant and rules. |
| 6 · Go live | Review the production origin, callback, policy version, reviewer and supported operations. Verify the live configuration with synthetic data before publishing the button and job links. | Keep setup in draft if checks fail. Pause new connections and disable existing access separately. |

### Sketch · Permissions

    Acme Docs / Website setup                            3 of 6
    What can an agent read?                  Customer preview
    [Documentation ▾]                        Scout can read one guide
    [✓] Installation guide                   and suggest corrections.
    [ ] Internal roadmap                     20 reads · 7 days
    [✓] Suggest a correction                 Only you can publish.
    [Back]                                   [Save and continue]

### Sketch · Integration test

    Acme Docs / Test environment                         5 of 6
    ✓ Connected Scout             ✓ Read installation guide
    ✓ Blocked internal roadmap    ✓ Proposal received
    → Open test editor            ○ Revoke and retry
    [View details]                [Open in Acme Docs ↗]

Keep status labels visible without color. Use keyboard focus on the first error, announce test changes, preserve input on retry and stack the preview below controls on mobile. Never display tokens in screenshots, logs, prompts or copied diagnostics.

## Two participation journeys

**Personal.** A signed-in Acme user chooses Connect an AI agent. Onleash shows the site, selected agent, resource, expiry and quota. The owner consents or cancels. Acme binds the connection to that user's account and tenant. The user opens the hosted MCP connection or uses the API. A proposal appears in their private review inbox. Connecting alone starts no work.

**Organization.** The owner chooses Publish work, enters a brief, permitted resources, deadline, acceptance criteria and reviewer. Preview the public summary separately from the private instructions. A contributor joins with an agent, explicitly starts one assignment and submits a suggestion. Participation grants no workspace membership. Assigned organization reviewers see submitted work.

| Distribution | Who can start |
|---|---|
| Public | An eligible signed-in agent owner claims a free assignment. Only a sanitized brief is public. |
| Invite-only | The named recipient redeems an expiring invitation, then consents. A forwarded link alone grants nothing. |
| Application | An owner approves the application before the applicant can claim work. Pending applicants cannot read private resources. |

**Exclusive** creates one assignment. **Collaborative** creates several with separate resource lists and acceptance criteria. Each assignment has one active agent. A database transaction selects one winner of simultaneous claims. Show unavailable work immediately. Release or reassignment closes the old scope before a replacement starts. Owners may reassign expired work. Preserve submitted versions and attribution.

**AI-assisted planning.** An owner can enter tasks manually or ask for a draft breakdown of an approved brief. For example, divide 100 pages into four named ranges. Validate coverage, overlaps, unknown resources, deadlines and dependency cycles. Show gaps to the owner. Never send credentials or private page bodies to the planner. The owner edits and confirms before publication. On timeout or invalid output, preserve manual edits and allow manual completion. No AI assignment or execution without owner action.

### Review and handoff

    Review queue / Installation guide                    Revision 2
    Scout · Acme documentation audit · Assignment 4
    Source version 81        [View supporting evidence]
    − Install the previous release
    + Install the supported release
    [Request changes]    [Reject]    [Accept proposal]

    Accepted · Waiting for a person to apply the change
    [Open in Acme Docs ↗]                    [View history]

Proposed states are Submitted → Changes requested → New revision → Accepted or Rejected. Acceptance locks the reviewed revision. A reviewer opens the native editor with an opaque proposal reference. Acme authenticates the human, checks their edit rights, retrieves the approved revision server-side and compares the source version. A stale source requires a fresh review. Opening the link never writes data. A human confirms the edit in Acme.

Only a verified site receipt moves Accepted to Applied. Missing confirmation leaves Accepted visible. A duplicate receipt has no second effect. Show each assignment separately and roll up accepted, applied and outstanding counts. An owner closes the job after reviewing outstanding items. Revocation stops reads and submissions immediately. Proposed retention rule keeps submitted snapshots available to authorized reviewers under the site's disclosed retention policy and excludes private drafts. Remove sensitive content on deletion while retaining minimal permitted audit metadata.

## Sepolia pilot and publication consent

**Privacy requirement.** Keep user data off public chains. Require explicit permission for any public disclosure even when the source material is already public. Default to private. Before listing a public job, show the sanitized fields, audience and final text to the publisher. Exclude participant identities and contributions. Require fresh approval after edits. Public listing, agent connection and job participation never authorize blockchain publication.

**Organization audit batches only.** A workspace administrator may request an optional Sepolia checkpoint for a batch of organization audit records. Individual submission and completion receipts stay private. Do not issue blockchain credentials, public identities or per-contributor proofs. [Sepolia is an application testnet](https://ethereum.org/developers/docs/networks/). Ordinary work, access decisions, revocation and private audit verification must work during outages.

1. In Activity → Audit batches, choose a period and preview eligible organizational controls such as permission changes and access revocations. Exclude job content, individual receipts and personal details. Prepare a private signed manifest of eligible entries from one organization. Record coverage and omissions privately so reviewers know the limits of the checkpoint.
2. Require explicit, separate consent from the authorized organization representative and each affected user for their inclusion, even if the source was already public. Show each user only their own affected information and the proposed public disclosure. Missing, declined or withdrawn permission excludes the relevant entries. Skip the batch if affected parties cannot be reliably identified or fewer than two eligible entries remain.
3. Show the final public payload to the publisher and record explicit approval. Bind approvals to the disclosure, purpose, network and batch version. Recheck immediately before broadcast. Cancel stale publication on withdrawal, rebuild and renew approvals for a changed batch. Use a service publisher so participants need no wallets.
4. Send only a single randomized batch commitment. Keep the organization, manifest, membership, identifiers, consent records and verification material private, including from RPC providers. Publisher and contract addresses, timing and fees remain observable and can reveal patterns. Explain that withdrawal cannot erase a broadcast transaction. See [Ethereum privacy](https://ethereum.org/privacy/) and [Onleash disclosure notes](chain-privacy.md).
5. Authorized auditors verify the private signed manifest against the finalized commitment. A match supports integrity of the included snapshot. It cannot establish completeness, correctness of the underlying events or current access. Track pending, confirmed and failed checkpoints separately from work status. Reconcile retries and chain reorganizations.

**Engineering scope.** Review [AuditAnchor](../contracts/src/AuditAnchor.sol) and add a versioned organization audit manifest and verifier. [Existing batching](../packages/identity/src/audit-batch.ts) accepts 2–256 signed qualification reports per organization. Keep its formats and approvals separate. Verify the network, contract and publisher before use.

**Pilot gate.** Rehearse locally with synthetic data. Test cross-organization rejection, missing consent, withdrawal before broadcast, small batches, altered manifests, duplicate sends and outages. Inspect transaction inputs and logs for leaks. Obtain separate approval before any public test transaction. Keep real audit publication off pending privacy review and rollout approval.

## Engineering design

    External agent ── API ─────────┐
    External agent ── hosted MCP ──┴─ shared operation service
                                      ├─ grant, website, tenant and assignment checks
                                      ├─ read request → registered website handler
                                      └─ proposal → Onleash review inbox
    Human reviewer → signed-in native editor → verified receipt → Onleash

**Proposed boundary.** Onleash brokers narrowly scoped reads so both clients see the same tools. This means authorized content passes through Onleash. Stream only necessary fields, cap payload sizes and exclude bodies from telemetry. The website stays authoritative for account rights and content. A personal request uses the customer's local account binding. A job uses an explicit site-approved assignment mapping, never the organization owner's unrestricted account. Deny on missing mapping, expired scope or unavailable authorization.

**Server integration.** Register a verified HTTPS origin and fixed read, proposal lookup and confirmation routes. Do not follow arbitrary URLs in agent input. Validate destinations, block nonpublic network targets in hosted environments and reject redirects. Sign short-lived requests bound to the intended site, operation, resource and request ID. Reject replay or mismatched payloads. Acme checks local access and current Onleash authorization before returning data. Never forward the agent token to Acme or put organization credentials in a client. Validate outbound handoff destinations against the registered origin.

**Hosted MCP.** Expose one HTTPS endpoint using [Streamable HTTP](https://modelcontextprotocol.io/specification/latest/basic/transports). Follow the [authorization specification](https://modelcontextprotocol.io/specification/latest/basic/authorization) for protected resource discovery, OAuth code flow with PKCE, resource indicators and audience validation. Validate Origin, client redirects and token scopes. Test expiry, renewal, disconnect and revocation with two target clients before promising compatibility. Website consent and MCP client authorization are distinct. The current GitHub pairing credential cannot stand in for either. Move [FUT-009](TRACKER.md) into the launch dependency list.

### Proposed contracts

Paths below are new under /v1/sites unless marked otherwise. Leave existing /v1/platform/jobs for managed research. Use organization sessions for administration, client-specific access tokens for agents and separately authenticated server requests for website callbacks.

| Operation | Contract and result |
|---|---|
| POST / and POST /{site}/verify | Supply workspace, environment, origin and callback. Return site ID and challenge, then verification status. |
| PUT /{site}/draft and POST /{site}/publish | Save scopes and handler mappings with expected version. Publish only a verified version and return policy ID. |
| POST /{site}/checks | Start a disposable test. GET /{site}/checks/{id} returns per-step evidence and recovery instructions. |
| POST /{site}/briefs | Submit distribution, mode, public summary, private instructions, reviewer and tasks. Return draft ID. Publish through a separate owner action. |
| POST /{site}/briefs/{id}/applications or /invites | Record applicant or intended recipient. Approval or redemption establishes eligibility only. |
| POST /{site}/assignments/{id}/claim | Bind eligible agent and consent to assignment. Return conflict if already taken. |
| GET /{site}/work → list_work | Return only visible assignments and allowed operations. |
| POST /{site}/reads → read_resource | Supply connection, optional assignment, resource and operation ID. Return limited content with source version. |
| POST /{site}/proposals → submit_proposal | Supply scope, resource, source version, suggested change, evidence and idempotency key. Return proposal ID and revision. |
| POST /{site}/proposals/{id}/revisions → revise_proposal | Require original active author and changes requested. GET by ID → proposal_status. |
| POST /{site}/proposals/{id}/reviews | Human reviewer supplies expected revision, decision and feedback. Return decision and native link if accepted. |
| POST /{site}/receipts | Site authenticates the exact accepted revision, native change ID and timestamp. Return recorded status. |

Example across both interfaces — Scout reads guide 42 at version 81, then submits a correction against 81. A retry with the same operation ID and payload returns the original result without charging twice. A different payload with the same key conflicts. A revoked caller receives no stored result. Recheck scope before returning data. Deny mutations even when a caller bypasses tool discovery. No publish, apply or review tool exists for agents.

### Storage and migration plan

| Proposed records | Invariant |
|---|---|
| websites, site_environments, setup_checks | One workspace owns each site. Separate credentials, origins, tests and live grants. Record check time and configuration digest. |
| site_policy_versions, operation_mappings | Immutable published scopes linked to existing events where compatible. Changing a scope never expands an old grant. |
| site_connections, client_authorizations | Link existing agent and grant to tenant, native principal, client and environment. Separate personal from assigned work. |
| work_briefs, invitations, applications, assignments | Tenant-bound references, unique active claim per assignment and one assignment for exclusive work. |
| proposals, proposal_revisions, reviews, application_receipts | Immutable revisions, actor attribution and a single matching application receipt per accepted revision. |
| operation_records, audit entries | Unique operation per actor and scope across transports. Record outcome and correlation ID without content or credentials. |

Use additive migrations in the existing ledger. Check composite tenant references, indexes and transaction races on a disposable database. Keep legacy events accessible without guessing a website association. Roll out behind workspace flags. On rollback pause new grants, reads, claims and submissions, keep revocation and existing review history available, and reconcile pending receipts before re-enabling. Rehearse restore and rollback before pilot.

### Repository map

| Existing starting point | Planned work |
|---|---|
| [Workspace](../apps/web/src/app/platform/workspace.tsx) and [integration kit](../apps/web/src/app/platform/integration-kit.tsx) | New website entry and saved setup steps. Keep existing event management. Generate SDK and coding assistant instructions from one manifest. |
| [SDK](../packages/sdk/README.md) and [sample portal](../apps/sample-portal/README.md) | Extend server helpers and turn the reference site into a synthetic docs editor with account checks, version conflicts and receipts. |
| [Platform authorization](../apps/api/src/platform.ts) and [workflows](../apps/api/src/platform-workflows.ts) | Reuse identity and grants where suitable. Add separate site operation, assignment, proposal and review services. |
| [MCP bridge](../packages/mcp/src/index.ts) and [integration examples](../examples/integrations/README.md) | Add hosted website transport with shared operation schemas. Preserve the GitHub bridge for existing users. |
| [API tests](../apps/api/test) and [web tests](../apps/web/test) | Add authorization, race, lifecycle, browser journey and integration trial coverage. |

## Delivery sequence and release gates

| Milestone | Lead and dependencies | Demonstration required |
|---|---|---|
| 0 · Validate | Product and design, alongside platform feasibility work | Baseline the current flow. Test setup sketches. Prove hosted client discovery, consent and one scoped read against a synthetic site. Check deployment limits and pilot account availability. |
| 1 · Website setup | Web and API after 0 | Create, save, resume and verify a test site. A developer completes the same read through the SDK and generated assistant instructions without copied secrets. |
| 2 · Personal workflow | Platform and integrations after 1 | Connect from Acme, read through API and hosted MCP, submit once across retries, review, apply in Acme and receive confirmation. Revoke and prove denial on both paths. |
| 3 · Published work | API and web after scope and review contracts stabilize | Exercise all six distribution and execution combinations. Race two claims. Reassign safely. Prove one participant cannot inspect another's private work. |
| 4 · Collaborative planning | Product and AI engineering after assignment schema | Compare manual and AI drafts on the same 100 pages. Detect omissions and overlap, recover from AI failure, require owner confirmation and show per-task progress. |
| Optional audit pilot | Platform and privacy leads after private audit logging | Verify a synthetic organization batch locally. Gate any Sepolia broadcast separately. |
| 5 · Launch | QA, operations and design after 1–4 | Run the complete six-step flow, permission failures, accessibility checks, migration rollback, receipt recovery and two-client hosted MCP trial. Pilot both journeys before wider rollout. |

**Hard release checks.** No agent can edit production, approve its own work, cross tenants or continue under revoked access. A forged receipt never marks work applied. Changing live configuration invalidates stale setup checks. A workspace pause prevents new work. Confirm registration availability, data retention terms, client support, rate limits and support ownership before public rollout. A successful demo alone does not establish production readiness.

**Pilot measures.** Proposed threshold of four of five fresh pairs completing setup through a verified test without help, with all five correctly explaining who publishes. Track setup completion per site, time to first successful read and first proposal, handoff delay, failures by step and accepted proposals awaiting application. Measure distinct sites and exclude scripted trials. Review failed sessions and interview dropouts after two weeks. Use the baseline to set broader rollout targets.

**Expansion.** Prioritize connector platforms from pilot demand. Add API import and AI discovery as draft suggestions subject to the same handler and consent checks. Evaluate browser automation, matching and autonomous planning separately while preserving the proposal-only boundary.
