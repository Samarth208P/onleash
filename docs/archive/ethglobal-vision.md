# Leash — the shared product idea

**Leash gets an AI agent ready for a platform to accept and use: create or connect it, establish its identity and permissions, test that it works, and return signed evidence.**

Built and owned together by **djay and sam** for ETHGlobal Agentic Markets, targeting **ENS and ParticleCS / Bloxchain**. This document records the original hackathon scope. See the [agent management report](../agent-management-report.md) for the proposed next phase.

The identity and governance implementation on Sam’s review branch is documented in the [operations guide](../identity-governance-operations.md). Public hosting, an authorized live Sepolia run and sponsor evidence remain open. Check the PR and deployment records before treating the implementation as shipped.

## Problem and customer

Organizations accepting external agents repeatedly assemble setup, account authorization, identity registration, wallet checks and qualification tests. Participants repeat those steps for each destination. Leash turns that process into one request and a hosted participant flow.

The first customer is a hackathon organizer onboarding a GitHub research agent. The organizer specifies its requirements; Leash performs setup and checks; the organizer decides whether to admit the agent. The same model can later support bounty platforms, data providers and companies onboarding external agents.

The value is the managed workflow and independently inspectable evidence. Identity registration alone is not the product. Passing a task does not establish universal competence, and a verified operator does not make every agent action safe.

## Reusable agent connections (2026-12-05 direction)

The connected-workflow extension adds wallet-owned organizations, managed research agent creation and explicit research jobs after scoped connection. The worker rechecks permission, validates signed public-repository output and releases results through a protected receiver route. See [system flow and service boundaries](../connected-workflows.md). These features provide a usable off-chain journey; they preserve independent ENS publication, account-policy approval and sponsor qualification gates.

Leash is a shared identity and governance service for agent owners and organizations running events, tasks and hackathons. Owners register an agent once and approve each organization connection separately. Organizations define immutable event rules and roles; owners choose an agent and consent to exact permissions, resource, expiry and usage limits. Both sides can revoke a connection and inspect authorization decisions. Organization services must enforce those decisions at their resource boundary. A registration proves key control, not competence or endpoint safety.

The existing ENS/ParticleCS onboarding remains the qualification and on-chain evidence path. The reusable platform is additive and does not turn an off-chain connection into on-chain approval. See [platform design and research](../agent-platform.md) for implementation boundaries and the connection protocol.

“Connect with Leash” takes inspiration from the familiar Google sign-in window: open a trusted connection screen, choose an agent, review permissions, approve and return to the organization. The analogy describes the interaction pattern. Google authentication is not a product requirement or a missing roadmap item.

## Hackathon product

| Capability | What Leash does | Evidence returned |
| --- | --- | --- |
| Agent setup | Provision one bounded GitHub research template; connect existing agents after the core demo. | Agent ID, runtime/endpoint, creation mode and readiness. |
| Operator and consent | Authenticate the participant, capture request-specific consent, and check organizer roster membership when requested. | Method, scope, timestamp and result; proof of personhood stays `not_requested` in the pilot. |
| GitHub access | Authorize selected repositories through a read-only GitHub App. | Installation and repository scope; account control and repository access remain separate checks. |
| ENS identity | Register an ENSv2 name under a controlled parent, publish approved discovery records and link the ERC-8004 identity. | Real resolution, registry reference and registration evidence. |
| Governed account | Configure a ParticleCS/Bloxchain Account with operator administration and a restricted agent executor. | Account address, chain, roles, observed policy and enforcement evidence. |
| Qualification | Run `repo-summary-v1` against an explicit rubric under resource limits. | Versioned outcome, runtime, latency and cost when measurable. |
| Result delivery | Return a signed, organization-scoped result and webhook; support refresh. | Per-check timestamps, expiry, evidence references and delivery ID. |

ENS makes the agent discoverable by other platforms. Bloxchain enforces what its account may execute. Leash coordinates these with consent, GitHub access and qualification. On-chain permissions do not constrain every off-chain tool action; runtime isolation and scoped tools remain necessary.

## One complete demo

1. **Request:** The organizer requests an agent for an approved repository and permits research-result receipt submission.
2. **Consent:** The participant follows a short-lived link, approves the scope, connects GitHub and confirms the operator role. Declining consent shows the exact remaining action.
3. **Provision:** Leash starts the bounded agent, gives it a separate signing key, and provisions/configures its governed account. Document ownership, recovery, revocation and custody before account setup.
4. **Identify:** Register its ERC-8004 identity and ENSv2 name. Publish only approved metadata and read the chain back before marking checks verified.
5. **Discover and qualify:** The portal resolves the name, validates identity/account references and contacts the actual endpoint. The agent reads the approved repo and completes the sample task.
6. **Execute within policy:** Submit the result hash through the governed account to the permitted receipt-contract function. Only the governed account is authorized as the receipt submitter.
7. **Prove rejection:** A labeled negative test uses the same restricted executor to attempt a forbidden permission change or target/function. Bloxchain rejects it on-chain. Show actual evidence, not a UI-only rejection or an unsent transaction portrayed as mined.
8. **Return and admit:** The organizer verifies the signed report, inspects individual checks and admits the agent. Refresh shows current observations rather than stale results.

Use a public demo repository. The receipt contains a result hash, never private reports, repository contents, tokens or prompts. The authorized portal presents the report. Trading, payment rails and a new marketplace are outside this MVP.

## API and shared behavior

The API implements request creation, list/detail/refresh; participant details, consent, GitHub callback and wallet/agent challenges; and public signature-verification keys. Exact wire behavior and adapter requirements are in [API v1](../api-contract.md). Routes needing absent real adapters report unavailable, not simulated success.

Shared schemas now include `ens_resolution`, `account_policy` and governed-account operator/executor/broadcaster/recovery roles. Agent challenge endpoints support the existing-agent API boundary. These changes require djay's review before integration; the existing-agent UI and real endpoint verifier remain pending.

Every result includes the request and organization reference, agent identity, role-labeled addresses, check outcomes, observation/expiry times and evidence references. Keep ENS binding, ENS resolution, account control and account policy separate. Contract accounts need an appropriate verification method; an EOA signature alone does not prove smart-account control.

Request states are `participant_action_required`, `provisioning`, `completed` and `action_required`. Completed means processing finished; admission still requires checking individual outcomes. An optional unavailable check must never be presented as passed.

Provisioning retries reuse the same agent, account and name. Persist completed steps and reconcile provider state after interruption. Refresh creates a new observation run; retrying that run must not repeat an on-chain action. Webhook retries reuse a delivery ID, and receivers verify signatures and deduplicate deliveries.

## Architecture and responsibilities

Starter stack: TypeScript, Node 22, pnpm workspaces, Next.js/React/Tailwind, Fastify, Postgres/Drizzle, viem, wagmi/RainbowKit, Octokit, Zod and Bloxchain packages. Vitest/Playwright and ESLint/Prettier provide tooling; Docker/Foundry are separate local prerequisites. See [local setup](../local-setup.md). Sepolia remains the preferred common network, subject to the partner integration spike.

| Contributor | Responsibility |
| --- | --- |
| djay / Claude / `djay` | `apps/web`, `apps/sample-portal`, `packages/github`, `packages/operator`, `packages/agent`; participant experience, runtime, research/receipt tool and demo UI. |
| sam / Codex / `sam` | `apps/api`, `packages/identity`, `contracts/`; storage, orchestration, signatures, ENSv2, governed account, receipt contract and evidence. |
| Both | `packages/shared`, product decisions, integration, submission and review. |

Backend modules now have implementation and local validation; Part 1 modules remain starter boundaries. Either person may improve any area, with coordination before overlapping edits and review of shared interfaces.

## Build order

1. **Validate dependencies:** prove real ENSv2 registration/resolution and Bloxchain deployment/permissions against current official tools. Do not promise unsupported policy behavior.
2. **Agree contracts:** shared types, API shapes, state transitions, signature format and evidence requirements.
3. **Complete the flow:** onboarding through research, identity discovery, governed receipt submission and signed admission result.
4. **Prove failure behavior:** denied consent, bad signatures, scoped access, retries, stale checks and on-chain rejection. Use focused verification appropriate to each boundary.
5. **Publish evidence:** hosted demo, public repository, reproducible README, chain links, feedback and recording. Complete the preserved partner checklist.

Existing-agent support, a second requester and richer metrics follow the complete partner demo. Fleet management, proof of personhood, trading and additional sponsors are deferred unless both contributors explicitly revise scope.

## Product boundaries

- Keep personal wallet keys out of Leash; separate operator, signing, execution and payment roles. Keep credentials out of prompts and logs.
- Organizations see only their own requests and consented results. Private data stays off-chain.
- Limit managed runtime resources, tools and provisioning rate; scope credentials to approved resources.
- Distinguish verified evidence, self-reported claims and unknown values. Represent expiry and revocation separately from reachability.
- Receiving platforms retain control of permissions they granted. Refresh before sensitive decisions; a signed historic result does not revoke access by itself.
- **Zero real-money spend:** use free/open-source tooling on existing hardware, local services, or verified free service tiers. No paid model APIs, hosting, databases, domains, RPC plans, mainnet gas or purchased test tokens. Use faucet-funded testnets and a free hosted URL. Verify free-tier limits and disable paid overages; if a quota is exhausted, pause or use a free alternative rather than upgrade. Record model and hosting choices only after confirming they meet this constraint and the functional live-demo requirement.

## Open decisions

The controlled ENS parent is `onleash.eth` on Sepolia, with real resolver/subregistry evidence. Hosted Supabase Postgres and the reusable connection platform are deployed on Vercel Hobby, including a separate HTTP API and durable worker. Hosted popup consent, authorization and revocation have been verified. Worker free-tier quotas and the remaining qualification prerequisites are documented in [deployment operations](../vercel-deployment.md). ERC-8004 registry selection and the qualification rubric remain open. Gemini Flash-Lite's Free tier is proposed for the runtime; account quotas and the real adapter still need validation. Ed25519 envelopes and Bloxchain receipt restrictions are implemented; see [chain integration](../chain-integration.md) for actual deployments, pinned upstream contracts and remaining network gates. Example agent/account addresses are not deployment claims.

Validate the onboarding checklist with actual organizers as time permits. Longer-term demand depends on reducing setup time and manual intervention, not only on minting an identity.

**Demo sentence:** An organizer requests an agent; Leash onboards it, makes it discoverable through ENS, configures its Bloxchain permissions, proves permitted and rejected actions, and delivers the signed evidence used to admit it.
