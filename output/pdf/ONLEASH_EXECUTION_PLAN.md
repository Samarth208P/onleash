# onleash | Execution plan

**Sam and Djay · Review draft 01 · 15 December 2026**

Proposed scope only. Implementation awaits founder review.

## One place to manage your agents

An owner should be able to see what each assistant can do, approve a specific action and check the result. Start with agents people already use.

### Who it serves

An everyday owner signs in with GitHub and pairs a compatible assistant. No wallet, model account or developer console is required to explore the guided demo. Developers get a separate area for integrating their apps.

### The first useful task

Scout spots outdated instructions in a repository. It proposes a comment on issue #42. The owner sees the exact text, approves once and opens the published comment from the activity record.

### Why someone would return

One inbox gathers requests across connected apps. An owner can compare outcomes, reduce a permission or pause an agent without searching through separate developer dashboards.

### The boundary of control

onleash governs actions that pass through participating integrations. An assistant may have independent access elsewhere. Show that distinction when pairing and when revoking access.

## From pairing to proof

A newcomer should complete the first supported connection in under three minutes and the first approved workflow in under five.

### Explore before signing in

Use an isolated workspace with clearly labeled sample data. Let visitors approve, reject and revoke a simulated request. The demo cannot contact an external account.

### Connect an existing assistant

Start with guided Model Context Protocol (MCP) pairing. Show the app name, resource, allowed operations, expiry and call limit. A paired installation and an independently verified signing key get different labels.

### Review the exact effect

Scout wants to post one comment on acme/docs issue #42. “The setup guide references Node 18. This package requires Node 22.” Show the requesting app and a five-minute expiry. Offer Reject and Approve once. Editing the text creates a fresh request.

### Find the result

Home highlights pending decisions. Agents holds profiles and access controls. Approvals shows requests. Activity links receipts and outcomes. Settings holds security and recovery. Keep developer tools and optional wallets in secondary navigation.

### Design for everyday use

Use plain language, responsive layouts, light and dark themes, keyboard support and reduced motion. Target WCAG 2.2 AA. Explain empty, offline, unknown and expired states without relying on color.

## Build the first working connection

Phases 0 through 3 take an estimated 20 to 31 engineering days. Each phase ends with a working demonstration before the next dependency is added.

### 0  /  Baseline and hosting     3-5 days

Reproduce registration, consent, research and denial after revocation. Inventory migrations, dependencies and both branch histories. Prototype the hosted API, callback, database and worker. Archive obsolete material only after tracing its dependencies. Gate the chain workflow separately.

### 1  /  Experience     5-8 days

Build reusable forms, dialogs, status messages and the mobile layout. Prototype the demo, add-agent wizard and approval inbox. Observe five representative users completing the journey without coaching. Record mistakes and revise before integrating live data.

### 2  /  Accounts     5-8 days

Sign in with GitHub. Backfill internal owner IDs, preserve wallet access and require proof of both accounts to link them. Add session controls, optional passkeys and recovery. Verify an existing owner retains all grants, history and agents after migration.

### 3  /  Agents     7-10 days

Deliver a private profile with identity, key versions, capabilities, connections and activity. Pair an MCP client using an expiring, single-use flow. Prove a separate external signing key, rotate it and confirm old receipts still verify. Test pause, resume and permanent disablement.

## Prove the action and its outcome

Phases 4 through 8 add 34 to 54 engineering days. The public beta depends on a real integration and an independent receiving app.

### 4  /  Approvals     8-12 days

Evaluate each proposal as allow, review or deny. Limit automatic access to granted reads. Require review for supported writes. Test expiry, simultaneous decisions, changed content, global pause and revocation before dispatch.

### 5  /  GitHub     6-10 days

Read a selected repository and issue. Use a separate GitHub App installation for comment publication. Verify the returned comment ID and body. Simulate a lost response and reconcile the result without a duplicate post.

### 6  /  Evidence     6-9 days

Build 7-day, 30-day and custom views. Reconcile totals against database fixtures across multiple connections and pages. Add redacted CSV and JSON exports and versioned evaluation tasks.

### 7  /  Integrations     7-11 days

Publish a TypeScript SDK, API reference, MCP tools, Agent2Agent (A2A) adapter and signed webhooks. Have a second developer connect an independent app, verify a receipt and demonstrate denial after revocation.

### 8  /  Public beta     7-12 days

Rehearse restore and rollback. Verify account isolation, accessibility, deletion, retention, quota controls and support procedures. Run a limited beta first. Expand registration only when the release criteria hold.

## Keep one source of truth

Keep the existing TypeScript monorepo. Separate the jobs of the owner interface, authorization service, execution worker and receiving application.

### Owner and agent identity

Next.js serves the dashboard. Fastify resolves the authenticated account and checks ownership. PostgreSQL stores grants and immutable identifiers. Wallet addresses and GitHub identities link to an internal owner ID. Separate organization sessions from owner sessions.

### Approval and execution

Bind each approval to the initiator, target, content, policy version and expiry. Recheck current access immediately before dispatch. Claim the job and reserve quota in one transaction. The worker uses a stable operation ID and a time-limited lease.

### What happens after a timeout

If a write may have succeeded, show Outcome unknown. The adapter checks the external result before any retry. If it cannot prove the outcome, route it to manual review. Revoking access cannot recall completed work.

### What counts as evidence

Store the decision, execution attempts and provider receipt separately. Report a signed claim, a provider acknowledgement and an independently verified outcome as distinct evidence. Show the source, time window and sample size. Leave unmeasured costs unknown.

## A commercial beta within free limits

The target is $0 in recurring infrastructure charges within the available quotas. Admission limits are part of the product design.

### Hosting and domain

Use a Netlify subdomain with HTTPS, Next.js and Fastify functions. Netlify permits commercial use on Free. Its 300 monthly credits cover multiple resources. Exhaustion can pause the entire site. Leave paid upgrades off.

### Database and execution

Retain PostgreSQL on Supabase Free, subject to launch terms and data-processing review. Its 500 MB database allowance and inactivity pause require monitoring. Trigger work on demand. Run a bounded recovery check every 15 minutes and measure actual consumption.

### Control demand

At 50% of the monthly allowance, review the forecast. At 75%, cut optional processing. At 90%, limit registrations and expensive jobs. Keep a waitlist. If authorization is unavailable, protected operations must stop.

### Launch evidence

Require four of five initial users to complete onboarding unaided. Demonstrate zero duplicate writes, cross-account disclosures or newly authorized actions after revocation in controlled tests. Restore an encrypted backup into an isolated environment and record the result.

## Separate identity from spending

The core beta works without a wallet. Financial features have separate release decisions, evidence requirements and funding needs.

### 9  /  Testnet     8-14 days

Inspect existing ENS, ERC-8004 and governed receipt integrations on main. Link a public identity with consent, verify current ownership and test transfer of that identity. Demonstrate an owner-signed test transfer, receipt tracking, constrained delegation and revocation.

### 10  /  Owner-signed funds     Review required

Require independent security and applicable legal review, rehearsed incident response and operational capacity. Display network, recipient, asset, fees and exact effect. The owner signs every transfer in their external wallet. Begin with limited networks and assets.

### 11  /  Autonomous budgets     Separate review

Require an explicit, expiring grant with recipient, asset, per-transfer and cumulative limits. Enforce restrictions at the spending account and demonstrate independent revocation while onleash is offline. Reconcile outcomes against settlement records.

### Funding decision

Independent reviews, network fees and financial operations may cost money. Leave these releases disabled if the necessary assurance and funding are unavailable. The core beta has no dependency on these milestones.

## Decisions for Sam and Djay

Use this page to record agreement, changes and owners before scheduling implementation. All responsibilities below are proposals.

### Product and first users

Can five owners bring an existing assistant and test the GitHub comment journey? Which compatible client should the team validate first? Choose a second receiving app and a developer who can test it independently.

### Proposed division of work

Sam leads identity, policy, data migration and deployment. Djay leads onboarding, the design system, user sessions and integration examples. Both review permission language, action receipts and launch evidence. Adjust for availability and strengths.

### Schedule and sustainability

Budget 54-85 engineering days for the core beta with one experienced engineer. Testnet brings the total to 62-99 days. These are effort estimates. Decide who monitors usage, runs restores and handles support when capacity is reached.

### Scope and sign-off

Confirm GitHub first, MCP before A2A, no hosted model and no financial authority in the beta. Decide whether future team management or higher usage could fund ongoing operations. Record objections and unresolved risks before approving Phase 0.

## Engineering handoff

### Repository boundaries

| Area | Responsibility |
| --- | --- |
| apps/web/src/features | Owner workflows, accessibility and display states |
| apps/api/src/services | Ownership, policy evaluation, actions, metrics and audit |
| apps/api/src/platform-worker.ts | Existing claim, lease and recovery logic adapted to bounded invocations |
| packages/shared | Validated requests, responses and typed action definitions |
| packages/identity and packages/agent | Signing, verification and runtime proofs, with separate key purposes |
| packages/github | GitHub access and provider evidence |
| packages/sdk, packages/mcp and packages/a2a | Add as independent consumers of the public contracts |
| apps/sample-portal and examples/integrations | Existing reference flow and independent integration example |

Use the current main branch as the baseline. The original assessment reviewed a simplified branch. Inspect existing qualification approvals, receipt signing and the transaction journal before extracting shared code. Avoid merging the historical deletion of the qualification stack into this work by default.

### Public interfaces

Keep existing consent, token exchange and connection APIs compatible. Proposed additions use the /v1/platform prefix. Validate requests and responses using shared schemas. Scope every resource read by the authenticated caller.

| Method and path | Contract |
| --- | --- |
| GET /agents/{id} | Owner profile, current key metadata, capabilities and status |
| GET /agents/{id}/activity | Cursor-paginated, redacted activity linked to receipts |
| GET /agents/{id}/metrics | UTC window, measured counts, coverage and data sources |
| POST /agents/{id}/pause or /resume | Reversible owner control, separate from permanent disablement |
| POST /agents/{id}/keys/rotate | Owner approval, proof of replacement and historical key retention |
| POST /actions | App or verified agent submits a typed proposal with an idempotency key |
| GET /actions/{id} | Caller-scoped status and outcome, without consuming execution quota |
| GET /owner/actions | Owner inbox filtered by status |
| POST /owner/actions/{id}/approve or /reject | Single decision for the current immutable proposal |
| GET /receipts/{id} | Authorized evidence, issuer, timestamps and verification state |

### Data and migration sequence

1. Add internal users, linked identities, recovery methods and explicit session roles. Backfill wallet owners using existing ownership records. Link GitHub by immutable provider ID. Never infer account ownership from an email match.
2. Add versioned agent keys, capabilities and runtime versions. Keep current UUIDs. Separate signing purposes. Retain public verification history and invalidate pending proposals tied to retired keys. Store no private keys in activity records.
3. Extend grants with versioned policy references. Add actions, append-only transitions, execution attempts and receipts. Keep existing GitHub research jobs usable. Record an authorized call separately from an executed action.
4. Store evaluations against task, evaluator and runtime versions. Aggregate before pagination. Track cancellations, unknown results and failed outcomes separately. Define success as succeeded divided by succeeded plus failed. With no resolved executions, show unavailable. Measure median and p95 using explicit start and finish times.
5. Reconcile row counts, orphaned references and ownership before switching reads. Roll out behind flags. On rollback, stop new dispatch, retain evidence and restore compatible reads. Never run migration rehearsals against live user data.

### Integration and trust rules

- GitHub sign-in identifies the owner. A different GitHub App installation provides repository access. Grant only the selected repository and required operations. A read grant never permits publication.
- Use client-compatible authorization for remote MCP. Offer a local bridge where needed. Expose proposal and status tools. Keep the approval operation in the owner interface. Clearly label the initiating application, installation or verified agent.
- Treat an A2A Agent Card as declared metadata. Validate control separately. Use external agents' own keys and distinguish declared skills from observed completions.
- Require fresh authentication for linking and recovery. Support a second verified credential before losing the first. Without a verifiable recovery method, suspend access and never silently transfer ownership.
- Keep prompts, credentials and raw customer content out of telemetry. Set a published retention schedule and verify account export and deletion before public launch.
- Unsupported operations are denied. After a timeout, reconcile with provider evidence. Do not automatically issue a second write when the first outcome is unknown.

### Quality and delivery

For each milestone, write an acceptance case first, verify the failure, implement the smallest complete workflow and recheck the behavior. Use Superpowers for milestone planning, test-driven implementation, debugging and independent review. Verify changing integration APIs with Context7. Keep changes in small pull requests and use the protected main branch workflow.

| Check | Required demonstration |
| --- | --- |
| Baseline | Frozen dependency install, package build, pnpm check, pnpm test, pnpm build, smoke tests and browser suite using isolated test data |
| Identity | Existing wallet owner retains two connections, account linking requires both proofs, lost credential recovery and retired key history work |
| Policy | Expiry, altered content, replay, concurrent requests at the quota boundary, pause and revocation before dispatch |
| Worker | Crash, abandoned lease, late result, provider outage and lost acknowledgement without duplicate publication |
| Metrics | More than 100 jobs, missing costs, cancellation, retries, no completed tasks and isolation between two organizations |
| UX | Keyboard-only navigation, mobile layouts, dark mode, demo isolation, denial explanations and unavailable service states |
| Operations | Meter deployment, requests, bandwidth, background work and recovery checks for seven days. Project monthly use with headroom. Rehearse backup restore, capacity limits and rollback. |

Record trial counts and skipped checks. Monitor queue age, unresolved writes, verification failures, provider quotas and first successful connection time. Keep public registration closed if the commercial terms, hosting prototype, data protection requirements or restore rehearsal fail review.

### Research decisions

Use the official MCP and A2A SDKs for compatibility trials. Compare the Agent Passport System with existing grants. Borrow repeated-trial evaluation from tau-bench and separate task completion from policy compliance using AgentDojo. Start with typed TypeScript policy rules, PostgreSQL aggregates and structured logs. Consider Open Policy Agent or Langfuse only when operational needs justify them. Evaluate MetaMask delegation and Agent0 on testnet. Keep AP2 and x402 for the later commerce review.

## Founders' decision record

| Topic | Decision or requested change | Owner | Review date |
| --- | --- | --- | --- |
| First supported client and test users | | | |
| MVP and exclusions | | | |
| Architecture and service terms | | | |
| Division of work and availability | | | |
| Quota policy and sustainability | | | |
| Financial release boundaries | | | |
| Phase 0 approval | | | |

## References

- [Research report](https://github.com/Samarth208P/onleash/blob/main/docs/agent-management-report.md)
- [Repository map](https://github.com/Samarth208P/onleash/blob/main/docs/architecture/README.md)
- [Netlify commercial use](https://www.netlify.com/solutions/web-applications/)
- [Credit rules](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/how-credits-work/)
- [Supabase limits](https://supabase.com/pricing)
- [Service terms](https://supabase.com/terms)
- [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk)
- [A2A SDK](https://github.com/a2aproject/a2a-js)
- [GitHub comments](https://docs.github.com/en/rest/issues/comments)
- [OWASP approval guidance](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html)
- [Agent Passport](https://agent-passport.org/)
- [tau-bench](https://arxiv.org/abs/2406.12045)
- [AgentDojo](https://arxiv.org/abs/2406.13352)
- [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004)
- [MetaMask](https://github.com/MetaMask/smart-accounts-kit)
- [Agent0](https://github.com/agent0lab/agent0-ts)
- [AP2](https://github.com/google-agentic-commerce/AP2)
- [x402](https://github.com/coinbase/x402)
