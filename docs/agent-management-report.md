# onleash | Agent identity, permissions and activity

Product and engineering assessment · 15 December 2026 · Repository snapshot `899029c`

## How this report applies to main

The assessment below reviewed the simplified branch at [899029c](https://github.com/Samarth208P/onleash/commit/899029c). The foundation lands on the [main baseline](https://github.com/Samarth208P/onleash/commit/1e8040a), which also contains ENS discovery, ERC-8004 registration and governed Sepolia receipt execution. The [recorded qualification](deployments/onleash-qualified-agent.json) documents a specific deployment and run. It does not demonstrate general agent spending authority.

On main, first evaluate the existing [approval service](../apps/api/src/services/approvals.ts), [receipt signer](../apps/api/src/services/receipt-signer.ts) and [transaction journal](../apps/api/src/transaction-journal.ts) before adding new equivalents. Treat the ERC-8004 experiment below as a portability check against existing data. Keep publication optional. The estimates concern the proposed owner workflow and exclude any migration of the qualification system.

See the [repository map](architecture/README.md) for the staged work areas.

## Recommendation

Keep the current platform and make the agent the owner’s starting point. A user should be able to pick an agent, see which apps can use it, review a proposed action, and inspect the outcome. The reusable product is the link between **identity, authority and evidence**. The first useful release can deliver all three without taking custody of funds.

The MetaMask analogy suggests three different needs. Account selection maps to choosing an agent. Connecting a site maps to granting an app limited access. Signing a transaction maps to authorizing a specific consequential action. The first two already have substantial implementation. The third requires a new workflow even for nonfinancial actions.

**First pilot** — A developer registers one agent, connects it to a repository review app, authorizes ten reads for a week and reviews the exact text of a proposed comment before publication. The app records the resulting comment ID. The owner can see outcomes across connections and stop future work. Use a test repository and a receiving app with its own authorized GitHub installation. Existing public README access provides no write permission.

I assume the initial customer is an agent owner working with a developer integrating a receiving app. Blockchain settlement is optional. If payments are the primary customer need, move the testnet experiment forward alongside the first pilot. Keep the same approval and evidence model.

## What exists today

This is a static review of source, migrations, docs and test cases. No deployment, benchmark, live signing operation or test suite was run for this report. “Implemented” means a code path exists. The [deployment guide](vercel-deployment.md) describes the existing environment.

| Area | Evidence in this checkout | Work remaining |
|---|---|---|
| Owner and agent registry | [Platform routes](../apps/api/src/platform.ts) support wallet sign-in, private owner lists, challenge proof for external Ed25519 keys and agent disablement. [Registry migration](../apps/api/migrations/0003_agent_platform.sql) gives agents UUIDs. | Retain UUID across key changes. Add key history, versioned capabilities and an owner profile view per agent. A key proof alone does not establish who operates an endpoint. |
| Managed signing | [Agent package](../packages/agent/src/index.ts) derives a distinct Ed25519 key from a shared seed and request ID. The [managed adapter](../apps/api/src/services/platform-runtime.ts) supplies the agent ID for this purpose. It signs probes and research proofs. | Managed identities depend on the same seed. Replacing it changes derived keys. Introduce key versions, independent rotation and recovery before expanding signing authority. |
| Access | [Shared schemas](../packages/shared/src/platform.ts) and [platform API](../apps/api/src/platform.ts) implement organization events, roles, resources, expiry, quotas, consent, code exchange, decisions and revocation. | Preserve the live authorization check. Add specific action details and approval state. A call quota cannot express a spend budget. The [handoff](agent-platform.md) is custom despite using PKCE. |
| Execution | [Workflow routes](../apps/api/src/platform-workflows.ts) reserve a call and queue a managed GitHub research job. [Job schema](../apps/api/migrations/0004_connected_workflows.sql) tracks leases, attempts and state. | The research path requires a managed agent. External registration does not grant execution. The job model requires a repo. Separate common action state from adapter data. |
| Metrics | [Owner UI](../apps/web/src/app/platform/managed-workspace.tsx) shows jobs. [Request metrics](../packages/shared/src/metrics.ts) cover setup, checks, durations and cost provenance in the separate qualification flow. | Produce owner-scoped aggregates over all platform records. The 100 latest jobs returned by the owner route are insufficient for historical totals. Avoid merging request and agent IDs. |
| Quality | [Research implementation](../packages/agent/src/index.ts) extracts a heading and introduction. [Runtime tests](../apps/api/test/platform-runtime.test.ts) cover independent comparison to the pinned source. | This validates a narrow result. It cannot establish reasoning quality, general reliability or model cost. Add a versioned task suite with objective outcomes. |
| Transactions | [Identity challenge](../packages/identity/src/challenges.ts) explicitly excludes transaction authorization. [Web](../apps/web/package.json) and [API](../apps/api/package.json) already depend on viem. | Add proposal review, wallet interaction, submission tracking and reconciliation only for supported action types. No evidence of a general transaction service. |

### Preserve these boundaries

| Actor | What its evidence means |
|---|---|
| Owner wallet | A person controlled the wallet during sign-in. Record separate consent for a connection and separate approval for any action requiring it. |
| Agent signing key | An agent key signed a scoped message. Keep the immutable agent ID and the signing key version on each proof. |
| Receiving application | The app controls its own resource access. It must enforce the decision immediately before acting and return evidence of the outcome. |
| Platform | Records the decision, quota reservation and evidence source. A [platform-signed report](../packages/identity/src/signing.ts) and an agent signature have different issuers. |
| Optional spending account | Controls funds under its own wallet rules. Bind the address and network explicitly. Never infer spending rights from the owner session or an Ed25519 proof. |

Revocation affects future work through participating integrations. It cannot undo a published comment, recall data already read or cancel a confirmed transfer. The product should show what has already happened and which requests were stopped.

## First release design

### Owner experience

1. **My agents** shows name, managed or external mode, last verified activity, open requests and current connections. Selecting an agent opens its profile.
2. **Identity** shows the stable ID, public key fingerprint, proof date, runtime version and declared capabilities. Distinguish declared capabilities from those observed in completed work.
3. **Connections** shows the requesting organization, app, resource, expiry, remaining calls and last decision. Keep the existing reduce-limit and revoke controls. Separate global agent disablement from revoking one app.
4. **Approvals** shows the initiating agent or app, destination, exact effect, expiry and reason for review. Editing any field creates a fresh proposal. Show denied, expired and pending requests separately.
5. **Activity** links a proposal to the permission decision, execution attempts, final outcome and receipt. Display unknown outcomes explicitly. Allow the owner to export a redacted history.

### Example approval

> **Scout wants to publish a comment**<br>
> Review Portal · acme/docs · issue #42<br>
> “The setup guide still references Node 18. The package requires Node 22.”<br>
> One comment · expires in 5 minutes · no permission to merge or edit files<br>
> **Approve once** / **Reject**

The example is illustrative. The owner approves fixed content. If the issue, repository or body changes, the previous decision cannot authorize the new content.

### Proposed architecture

```mermaid
flowchart LR
  A[Agent or receiving app] --> B[Typed proposal]
  B --> C[Check connection and policy]
  C -->|deny| D[Decision log]
  C -->|review| E[Owner inbox]
  C -->|permitted read| F[Recheck and reserve once]
  E -->|approve once| F
  E -->|reject| D
  F --> G[Adapter or owner wallet]
  G --> H[Verify outcome or reconcile]
  H --> I[Receipt and agent metrics]
  D --> I
```

The current receiving app initiates research. Start with app-submitted proposals and label the app as initiator. To support agent-initiated actions later, require a signed proposal tied to the registered agent, current connection, destination, expiry and unique request ID. Do not label an app request as agent-signed without that evidence.

## Research and reuse decisions

Source links lead to the original papers, specifications and repositories reviewed for this report. Recommendations are based on documented capabilities. No third-party code was installed or independently audited.

### Highest-value projects

| Project | What to reuse | Decision and proof before adoption |
|---|---|---|
| [Agent Passport System](https://agent-passport.org/) | Closest conceptual comparison for agent identity, principal, scoped authority, budgets and receipts. | **Study first.** Map one existing grant and decision into its vocabulary. Check whether a second app can verify the receipt and query current revocation. Treat its draft protocol as an interoperability experiment. |
| [1Claw agent policies](https://1claw.co/docs/dashboard/agents-policies) | Product reference for agent policy management, key lifecycle and approvals. | **UX comparison.** Time the same onboarding and approval journey in the pilot. Evaluate hosted custody separately if customers request it. |
| [A2A protocol](https://github.com/a2aproject/A2A) and [JavaScript SDK](https://github.com/a2aproject/a2a-js) | Agent Cards, skills and remote task exchange. The project already reads a runtime card with a custom signing key field. | **First external runtime experiment.** Map one skill to one permission and run a harmless task against an independent runtime. Require separate proof and consent. A card is descriptive. |
| [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) | Expose a small set of onleash operations to tool-using clients. | **Use first if the pilot starts in an MCP client.** Offer proposal creation and status reads. Keep approval in the owner UI. Choose either A2A or MCP for the first integration based on who initiates work. |
| [Langfuse](https://github.com/langfuse/langfuse) | Trace model calls, timing, usage and evaluations through OpenTelemetry once an actual model is involved. | **Defer until model execution.** Correlate with job IDs and compare usage with provider records. Start with metadata only. Keep durable authorization history in Postgres. |
| [Open Policy Agent](https://github.com/open-policy-agent/opa) | Separately versioned and testable rules across multiple services. | **Defer.** Start with typed TypeScript rules. If customers need independently managed policies, compare OPA decisions against saved cases. Keep atomic usage reservations in the database. |
| [IBM ContextForge](https://github.com/IBM/mcp-context-forge) | Gateway for multiple MCP, A2A and API integrations. | **Evaluate for enterprise deployments.** Avoid introducing a second registry until there are multiple backends to route. Verify that onleash still receives the correct actor and resource. |

### Wallets, delegation and portable identity

| Option | When it helps | Recommended experiment |
|---|---|---|
| Existing viem and wagmi plus [EIP-712](https://eips.ethereum.org/EIPS/eip-712) | Owner-present signature over a structured message. EIP-712 itself provides no replay protection. | Start with a versioned, expiring, single-use approval tied to a specific app and action. Verify the displayed fields match the stored request. Track an actual transaction separately. |
| [MetaMask Smart Accounts Kit](https://github.com/MetaMask/smart-accounts-kit) and [delegation contracts](https://github.com/MetaMask/delegation-framework) | Owners want constrained delegation that a smart account can enforce. | Preferred delegation experiment after owner-present signing. On a test network, demonstrate one allowed action, a rejected out-of-scope action and revocation. Measure account setup, fees and provider dependencies. |
| [Coinbase AgentKit](https://github.com/coinbase/agentkit) and [Agentic Wallet Skills](https://github.com/coinbase/agentic-wallet-skills) | Alternative when developers need wallet operations from an agent runtime. | Compare one sandbox action against the MetaMask path using the same criteria. Confirm where keys live, who enforces limits, how users recover control and how receipts are exported. Avoid exposing unrestricted actions to the model. |
| [ERC-8004 draft](https://eips.ethereum.org/EIPS/eip-8004), [registry contracts](https://github.com/erc-8004/erc-8004-contracts) and [Agent0 TypeScript SDK](https://github.com/agent0lab/agent0-ts) | Public identity discovery, feedback and validation across organizations. | Start read-only. Link a test identity using registry, chain and token ID. Verify current ownership and behavior after transfer. Require explicit publication consent. Keep private activity and internal UUIDs independent of the registry. |
| [AP2](https://github.com/google-agentic-commerce/AP2) and [x402](https://github.com/coinbase/x402) | AP2 models payment intent and mandates. x402 supports HTTP payment flows. | Only prioritize for a paid API or commerce pilot. Demonstrate one quoted price, explicit authorization and a matched receipt. Neither supplies the complete owner dashboard or performance record. |

**Selection rule.** Prefer the existing dependencies for the first demo. Introduce one new integration at a time. Before adoption, record the exact package version, license for the component being shipped, release activity, support for the repo’s Node and TypeScript versions, hosted dependencies, integration time and exit path. A repository link alone establishes none of those deployment guarantees.

### Research that changes the design

- [τ-bench paper](https://arxiv.org/abs/2406.12045) and [implementation](https://github.com/sierra-research/tau-bench) evaluate the resulting environment state and consistency over repeated trials. For onleash, verify that the expected comment exists exactly once on the intended issue. Run each fixture several times and publish both ordinary success and the fraction passing every trial. A plausible answer in chat is insufficient evidence.
- [AgentDojo paper](https://arxiv.org/abs/2406.13352) and [benchmark](https://github.com/ethz-spylab/agentdojo) evaluate tool-using agents in the presence of untrusted content. Measure useful task completion and policy compliance separately. Repository content must never determine which permissions a caller receives.
- [RFC 9396](https://www.rfc-editor.org/rfc/rfc9396.html) defines rich authorization details. Borrow its explicit representation of action type, location and parameters for consent. If partners require OAuth interoperability, evaluate a conforming authorization server separately. A similar JSON shape does not establish compliance.
- [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) separates identity, reputation and validation. Follow that separation internally. A user review, a signed result and an independently checked result should have different labels and sources.

## Engineering backlog

### 1. Profile and metrics

Extend [platform types](../packages/shared/src/platform.ts), [Fastify routes](../apps/api/src/platform.ts) and the [owner workspace](../apps/web/src/app/platform/workspace.tsx). Add owner-only reads under `/v1/platform/agents/:id` with subresources for connections, activity and metrics. Use cursor pagination and bounded UTC windows. Aggregate on the server before pagination. Restrict organization views to their own connections and events.

| Metric | Definition | Caveat |
|---|---|---|
| Active connections | Count grants currently usable under the same rules as authorization | Show exhausted, expired and revoked separately |
| Decisions | Distinct recorded allows and denies by action and reason | Requests rejected before a decision record are outside this denominator |
| Execution success | Succeeded / (succeeded + failed) for jobs finishing in the window | Show raw counts, cancellations, pending and unknown outcomes separately. Empty denominator means unavailable |
| End-to-end latency | Median and p95 of finished time minus created time | Capture explicit start and finish timestamps. Do not infer execution time from a mutable update timestamp |
| Verified task success | Independently verified passes / evaluated tasks, grouped by task and version | Show evaluation coverage, sample size, time window and evaluator |
| Cost | Sum measured provider charges by currency with coverage | Leave missing costs unknown. Show network fees separately |
| Approval burden | Reviews requested, median time to decision and expiry count | Separate owner delays from agent runtime |

Start with 7-day and 30-day windows. Prevent duplicate counts by aggregating jobs and decisions separately before joining. Show a sample such as “18 of 20 completed jobs succeeded, 3 cancelled, 6 independently checked.” Never turn that into a universal trust score.

### 2. Data and API changes

Use additive migrations after [0004](../apps/api/migrations/0004_connected_workflows.sql). The following names are proposals.

| Record | Essential fields and invariants |
|---|---|
| `platform_agent_keys` | Agent ID, key ID, algorithm, purpose, public key, provider reference, validity interval, status. Backfill current public keys. Retain verification history and record any unknown historical intervals. |
| `platform_agent_versions` | Agent ID, version, declared capabilities, runtime metadata, evidence source and observed time. Pin the version used by each run. |
| `platform_actions` | Connection, initiator, typed payload, schema version, digest, expiry, policy version, state, idempotency key and decision reference. Same key with different input must fail. |
| `platform_action_events` | Append-only transitions with actor, time, request digest, reason and correlation ID. Preserve rejections and expiry even if execution never starts. |
| `platform_receipts` | Action ID, external operation ID, outcome, proof issuer, verification status and timestamps. Distinguish provider acceptance from final success. |
| `platform_evaluations` | Job or action, task version, evaluator, expected outcome reference, observed result and provenance. Keep raw customer content out of shared metrics. |

Backfill in batches, compare new and legacy reads, then switch behind a feature flag. Leave existing research jobs intact and reference them from activity views. Roll back by disabling new writes and restoring legacy reads while retaining evidence.

### 3. Approval and execution lifecycle

Proposed routes under `/v1/platform` use separate caller roles.

| Route | Responsibility |
|---|---|
| `POST /actions` | An authorized app proposes a typed operation for its connection. Validate the resource, scope and expiry. Return a stable action ID and review status. |
| `GET /owner/actions` | The owner lists pending requests and sees the exact effect, caller and deadline. |
| `POST /owner/actions/:id/approve` or `/reject` | Record a single decision against an immutable digest and expected state. Expired or changed requests require a new review. |
| `GET /actions/:id` | Return only the caller’s authorized status and receipt fields. A status check consumes no execution quota. |

Implement a single policy decision function returning deny, review or allow with reason and version. Begin with permitted scoped reads, mandatory review for comment creation and denial for unsupported actions. Approval can narrow an existing grant but cannot expand it.

Immediately before dispatch, recheck the current grant, agent state, approval and deadline. Reserve quota and claim execution atomically. Use a stable operation ID across retries. When the provider may have accepted a write, mark it **outcome unknown** and reconcile using provider evidence before retrying. If reconciliation is impossible, require manual resolution. Database uniqueness alone cannot guarantee one external write.

For wallet actions, show network, account, recipient, asset, amount, fees and decoded effect. Treat wallet rejection, submitted, confirmed and reverted as separate outcomes. A submitted transaction can settle after revocation. Continue tracking it. Keep the first testnet transaction owner-signed and prohibit unattended spending in this pilot.

### 4. Key lifecycle

Introduce a signer interface with separate purposes for research results, action proposals and optional wallet operations. Keep private material outside application records. Existing external agents retain their keys. For normal rotation require owner authorization and proof of the replacement key, record continuity with the prior key where available and invalidate pending requests bound to retired keys. Define a separate audited recovery flow for lost keys. Test recovery on disposable identities before migrating managed agents. Verify historical receipts with the key valid at issuance and flag compromised periods.

## Delivery sequence and effort

Planning estimate for one engineer familiar with this TypeScript monorepo, a working local database and runtime, and a cooperative pilot app. These are engineering days, excluding partner delays, external review and production custody work. Estimates have not been measured against team velocity.

| Order | Work | Days | Demonstrable exit criterion |
|---|---|---:|---|
| 0 | Reproduce existing flow and agree on pilot scope | 1–2 | Register, connect, run, revoke and demonstrate a denied follow-up in a clean environment |
| 1 | Agent profile, history and basic metrics | 4–6 | One agent with two connections has correct totals across more than 100 jobs. Another owner cannot read them |
| 2 | Typed proposals, policy, owner inbox and event history | 5–8 | Rejection, expiry, changed payload, simultaneous approval and revocation are covered by integration tests |
| 3 | Test repository write adapter and outcome reconciliation | 4–7 | Approve one comment, verify it appears once and recover from a lost response without duplicating it |
| 4 | Versioned keys, rotation and recovery rehearsal | 4–7 | One agent rotates independently, old receipts verify and retired keys cannot authorize new work |
| 5 | Independent app integration, TypeScript client and pilot review | 3–5 | A second developer completes the flow from documentation and can verify the receipt |

**Total for the proposed pilot is 21–35 engineering days.** The first visible profile milestone is 5–8 days including baseline setup. Use the first three stages to validate demand before committing to the rest. These estimates exclude an LLM runtime, public registry, browser extension and real-money rollout.

Optional experiments, estimated separately, are 2–4 days for one external protocol adapter, 3–5 days for an owner-signed testnet flow, 2–4 days for a read-only ERC-8004 link and 3–5 days for a small evaluation suite with a model-backed adapter. Each estimate covers a prototype only.

### Verification and release gates

Extend the existing [platform tests](../apps/api/test/platform.test.ts), [workflow tests](../apps/api/test/platform-workflows.test.ts) and [browser flow](../apps/web/test/platform-browser.mjs). Preserve their coverage of consent, quotas, tenant boundaries, retries, expiry and late results. Follow [local setup](local-setup.md) and run the repository build, checks and tests with database-backed suites enabled. Record skipped suites explicitly.

- **Correctness** — For each supported action, compare the owner-visible history with the external end state. Include concurrent retries, expired approvals and revocation before dispatch.
- **Isolation** — Confirm one organization sees only its own records and an agent cannot approve its own action. Verify that exports omit secrets and unrelated customer content.
- **Operability** — Monitor queue age, unresolved outcomes, job failures and receipt verification failures. Rehearse backup restoration and key recovery. Establish worker ownership and escalation before promising availability.
- **Pilot evidence** — Track time to first verified result, connection completion, approval delays, user understanding of permissions, duplicate external effects and denied calls after revocation. Target zero duplicate writes and zero newly authorized actions after revocation in controlled trials. Report trial counts.
- **Expansion decision** — If users mostly ask “what did my agent do?”, prioritize more adapters and evaluations. If they need unattended paid actions, validate provider-enforced spending limits and recovery first. If multiple apps need to discover the same public agent, prioritize portable identity.

The first implementation ticket is an owner-scoped agent detail API and page using existing records. It makes the product useful immediately and exposes the missing evidence before introducing additional infrastructure.
