<a href="https://onleash-pearl.vercel.app"><img src="docs/readme/hero.png" width="100%" alt="onleash: let agents in, on your terms. One identity for every agent. Scoped access, signed consent and a full record of use. Revoke it any time."></a>

<p align="center">
  <a href="https://onleash-pearl.vercel.app/platform"><img src="docs/readme/button-platform.png" height="50" alt="Open platform"></a>
  <a href="https://onleash-portal.vercel.app/connect"><img src="docs/readme/button-demo.png" height="50" alt="Try the live demo"></a>
  <a href="https://onleash-pearl.vercel.app/evidence"><img src="docs/readme/button-evidence.png" height="50" alt="Onchain evidence"></a>
</p>

<p align="center"><b>Agent access, under your control.</b> · <a href="#built-for-ens--particlecs">Integrations</a> · <a href="#run-it-yourself">Run it yourself</a></p>

# Leash

**Release status · Owner preview.** Public multi-organization signup is planned. Follow the [task tracker](docs/TRACKER.md), [roadmap](docs/ROADMAP.md), [release checklist](docs/RELEASE-CHECKLIST.md) and [decision log](docs/DECISIONS.md).

[Try the guided demo](https://onleash-pearl.vercel.app/demo) without signing in, or open the [owner workspace](https://onleash-pearl.vercel.app/platform). The [Docker guide](docs/owner-preview.md) covers local setup, approvals and receipts. See the [architecture](docs/architecture/README.md) and the original [assessment](docs/agent-management-report.md).

AI agents are starting to work across apps, teams and events. Every new destination brings the same questions: **Whose agent is this? What can it do here? How do we cut off access?**

**Leash gives agent owners and organizations a shared place to answer them.** Register an agent once. Connect it to an event or task. Approve the exact access. Track usage and revoke the connection when the work is over.

Built by **djay + sam** for **ETHGlobal Agentic Markets**, with **ENS** for discovery and **ParticleCS / Bloxchain** for governed on-chain execution.

## Local owner preview

Use local `/demo` for the walkthrough, `/platform` for the owner workspace and `/platform/organizations` for organization setup. The hosted links, `/dashboard` qualification flow and separate sample portal below describe earlier demos. The API and worker require the exact bundled ledger. See [change review and rollback](docs/change-review.md).

Open the [Docker guide](docs/owner-preview.md) to run the guided demo, dashboard, API, managed runtime and database on your machine. The [MCP and SDK examples](examples/integrations/README.md) explain how to pair a compatible assistant.

## One identity. Permission for every connection.

Think of the familiar sign-in popup, built around an agent: choose who is going to act, see what they are asking to do, and approve.

<img src="docs/readme/flow.png" width="100%" alt="Four steps: 1. Choose an agent, registered once with proof of its signing key. 2. Approve access after seeing the organization, role, resource, expiry and call limit. 3. Connect to the app, which gets one scoped connection. 4. Check each operation: Leash decides before every protected call, and access can be revoked any time.">

Either party can revoke access. The app enforces the current authorization decision before each protected operation.

| For the person bringing an agent | For the organization welcoming it |
| --- | --- |
| **Bring your agent.** Prove control of its signing key and keep a reusable identity. | **Set the rules.** Define roles, permissions, resources, expiry and call limits. |
| **Know what you approve.** Review each organization and event before connecting. | **Add “Connect with Leash.”** Use a hosted consent flow and server-side code exchange. |
| **Stay in control.** Inspect activity, lower limits, revoke access or permanently disable your agent. | **Check before acting.** Enforce authorization at the protected resource and inspect decision history. |

An identity travels with the agent. Permission belongs to a specific connection. Access to one event never grants access to another.

## Take it for a spin

The **earlier hosted connection demo** was demonstrated in the [owner workspace](https://onleash-pearl.vercel.app/platform) and [receiving portal](https://onleash-portal.vercel.app/connect).

1. **Create a research agent** in the owner workspace after signing in. Leash manages its signing key and bounded runtime. You can also register an existing agent using its own key proof.
2. **Open the receiving portal** and choose **Connect and run research** to request one public-repository research job. Ordinary **Connect with Leash** grants access without starting work.
3. **Review the request** in the consent window: organization, event, role, resource, expiry and call limit. Select your agent and approve.
4. **Inspect the result.** The worker reads a pinned public GitHub commit, verifies the signed result against the source, and checks authorization again before the portal displays it.
5. **Revoke the connection** in Leash, then try again. The next protected operation is denied.

The hosted demo event allows **20 authorized calls per agent** and expires **5 January 2027, 00:00 IST**. Revocation is permanent for that event/agent pair; reconnecting does not reset its quota. Owners can create one organization and rotate its integration key. Existing provisioned keys remain supported. See the [demo configuration and operating limits](docs/vercel-deployment.md).

## Built for ENS + ParticleCS

The first qualification workflow is a **GitHub research agent joining an organizer's event**. The agent reads an approved repository, returns its research, and records a result hash through a governed account. The organizer gets inspectable evidence for each check.

<img src="docs/readme/qualification.png" width="100%" alt="Qualification flow: the owner approves the scope; the agent researches the approved repository, gets an ENS name and ERC-8004 identity, and runs under a Bloxchain account policy; the result hash is recorded through a governed receipt; the receiving portal verifies identity, policy and receipt, then decides admission.">

*One reviewed Sepolia request completed this flow on 5 December 2026: live identity, governed receipt, eight qualification checks and an unlocked receiving portal. [Public evidence](docs/deployments/onleash-qualified-agent.json), also shown with explorer links on the [evidence page](https://onleash-pearl.vercel.app/evidence).*

| Integration | Its job in Leash | Where to look |
| --- | --- | --- |
| **ENSv2** | Give the agent a discoverable name under `onleash.eth`; publish approved records and resolve them independently in the portal. Discovery uses the ENSIP-26 `agent-endpoint[a2a]` record and ERC-8004 identity references. | [Identity implementation](packages/identity/src) · [Chain integration](docs/chain-integration.md) |
| **ParticleCS / Bloxchain** | Separate operator administration from the restricted agent executor. Allow the approved receipt call and reject forbidden actions through account policy. | [Contracts](contracts) · [Identity and account flow](docs/identity-and-accounts/README.md) |
| **Signed results** | Deliver organization-scoped outcomes with observation times and evidence references, so the receiver can verify what it is accepting. | [API contract](docs/api-contract.md) · [Receiving portal](apps/sample-portal/README.md) |

Only the **result hash** belongs on-chain. Reports, repository contents, tokens and prompts stay off-chain.

## What you can verify today

| Layer | Evidence and current status |
| --- | --- |
| **Hosted research workflow** | Wallet-owned organization/key recovery, managed creation, explicit connect-and-run, real public GitHub work, source-checked results and revoked-access denial passed against hosted services. See [connected workflows](docs/connected-workflows.md). |
| **Hosted connections** | Wallet and agent signatures, popup consent, protected access, usage and revocation were exercised against the hosted API and Supabase. |
| **Sepolia parent identity** | `onleash.eth` is registered on **Sepolia · chain ID 11155111**. [Registration transaction ↗](https://sepolia.etherscan.io/tx/0xfa8a8dc4b1db2dcb9edc7c1b5c6174fa4c89847514d47af1575bb1eb27dd31cf) · [Address and resolver manifest](docs/deployments/onleash-sepolia.json). |
| **Sepolia operational setup** | Eight reviewed transactions deployed ResearchReceipt and one isolated request resolver, granted registration-only issuance and funded dedicated senders. [Verified transactions and costs](docs/deployments/onleash-operations-live.json). |
| **Public agent qualification** | The live ENS agent subname and ERC-8004 identity resolve to the approved runtime/account. Ten further transactions created the governed account, applied its restricted policy and recorded the research hash. All eight checks completed; the webhook delivered with HTTP 200 and the receiving portal unlocked. [Public transaction and admission evidence](docs/deployments/onleash-qualified-agent.json). |
| **Local qualification rehearsal** | Signed consent, identity discovery, allowed receipt execution, forbidden-target rejection and receiver verification passed on a disposable Sepolia fork. No public transaction is broadcast by this rehearsal. |
| **Complete public sponsor demo** | Public identity, governed Account, allowed receipt execution, a mined policy rejection and qualified admission are verified, and the Bloxchain Builder Feedback Form is submitted. [Rejected transaction ↗](https://sepolia.etherscan.io/tx/0x7e8dc19f7f03bf03c88971aa54847cab36816559b67154cc3dccf1b3aaeae91e) · [Rejection record](docs/deployments/onleash-policy-rejection.json) · [Builder feedback](FEEDBACK.md). |

Pinned integration packages: **`@bloxchain/sdk` 2.0.2** and **`@bloxchain/contracts` 2.0.0**. The public evidence describes one reviewed Sepolia request. Publication still requires explicit approvals and dedicated signing operations; qualification freshness is rechecked at admission. Free-tier availability and single-workstation pilot custody remain limitations.

### The boundary matters

Verified public run on **5 December 2026, 21:24 IST**: [governed receipt transaction](https://sepolia.etherscan.io/tx/0x5d2929229026b8fd236e8959310955a380b0655de4114155d7de4c94beffd253), [governed account](https://sepolia.etherscan.io/address/0x2aB9A61374476420A5Af7b86FB0aFa5bF2CC6a81), and ERC-8004 token **11779** for `agent-fe2ea02d43364531b0b95b1cab09c8e7.onleash.eth`. The [public manifest](docs/deployments/onleash-qualified-agent.json) preserves all ten operational transactions, check timestamps and the observed portal admission. This receipt binds repository commit `c0a508e66636fd725f6351ce84836de691bfa0a3`; later default-branch revisions require a new request/receipt rather than overwriting this immutable result. Admission also requires fresh checks, so the historical unlocked result is not permanent access.

Leash supplies authorization decisions; receiving apps enforce them before protected operations. Agent registration proves key control, not competence or endpoint safety. Bloxchain governs account execution, not every off-chain action an agent could take. Ordinary connections and on-chain qualification remain separate approvals.

Connection usage counts authorized operations, not model tokens. The protocol is purpose-built and does not claim full OAuth/OIDC compliance. Hosted services run within free-tier limits; availability and remaining qualification setup are documented in the [deployment guide](docs/vercel-deployment.md).

## Integrate your organization

The hosted workflow supports wallet-owned organization creation, managed agent setup and durable repository research after connection. See [connected workflows](docs/connected-workflows.md). A research result is separate from ENS/ParticleCS qualification; the [qualified agent manifest](docs/deployments/onleash-qualified-agent.json) records that additional path for one agent. The [public policy rejection](docs/deployments/onleash-policy-rejection.json) is recorded separately.

Open [organization setup](https://onleash-pearl.vercel.app/platform/organizations), publish access rules, and copy the generated server configuration. Follow the [organization quickstart](docs/organization-quickstart.md) for the receiving-app starter and an allow/revoke/deny rehearsal. Sign in to create an organization or use an existing provisioned key. Store the one-time integration key on your receiving server; no Leash deployment is needed for hosted integrations. For the current local preview, use [local organization setup](http://localhost:3000/platform/organizations).

## Run it yourself

Use **Node 22.16+ within Node 22** and **pnpm 11.9.0**.

```sh
pnpm install --frozen-lockfile
pnpm build
```

Then follow [local setup](docs/local-setup.md) to configure the API, database and signing keys in one ignored root `.env`, using the [root template](.env.example). Package commands select the appropriate service settings; no per-service env files are needed. The [web app](apps/web/README.md) runs on port **3000**, the [receiving portal](apps/sample-portal/README.md) on **3001**, and the [API](apps/api/README.md) on **3002**. The connected workflow requires migration **0004**; see its [setup and contract](docs/agent-platform.md).

For the local identity/account rehearsal, install the [Docker, Foundry and RPC prerequisites](docs/identity-and-accounts/README.md), then run:

```sh
pnpm db:up
pnpm demo:local
```

Use `pnpm demo:review` for manual approval prompts. Both use a local fork; neither broadcasts public transactions. The project uses free tooling, free-tier services and faucet-funded testnets, with no paid fallback.

<details>
<summary><strong>Inside the build</strong></summary>

| Layer | Stack / source |
| --- | --- |
| Owner and organization experience | Next.js, React, wagmi / RainbowKit · [`apps/web`](apps/web) |
| Receiving application | Next.js, server-side authorization and signed-result verification · [`apps/sample-portal`](apps/sample-portal) |
| API and durable worker | Fastify, TypeScript, PostgreSQL / Supabase · [`apps/api`](apps/api) |
| Identity and execution | viem, ENSv2, ERC-8004, Bloxchain, Solidity · [`packages/identity`](packages/identity) · [`contracts`](contracts) |
| Shared contracts and adapters | Zod / TypeScript · [`packages/shared`](packages/shared) · [`packages/agent`](packages/agent) · [`packages/github`](packages/github) · [`packages/operator`](packages/operator) |

`pnpm check` runs type, lint and formatting checks. `pnpm test` and `pnpm test:smoke` need an isolated `TEST_DATABASE_URL` for database coverage. Foundry tests run with `pnpm --filter @leash/contracts test`. See [exact validation setup](docs/local-setup.md).

</details>

---

<p align="center">
  <a href="https://onleash-pearl.vercel.app/platform"><img src="docs/readme/tile-platform.png" width="23%" alt="Agent platform"></a>
  <a href="https://onleash-pearl.vercel.app/dashboard"><img src="docs/readme/tile-qualification.png" width="23%" alt="Qualification"></a>
  <a href="https://onleash-pearl.vercel.app/setup"><img src="docs/readme/tile-setup.png" width="23%" alt="Agent setup"></a>
  <a href="https://onleash-pearl.vercel.app/guide"><img src="docs/readme/tile-guide.png" width="23%" alt="Guide"></a>
</p>

**Built by djay + sam, with Codex and Claude.** [Original hackathon vision](docs/archive/ethglobal-vision.md) · [Bloxchain feedback](FEEDBACK.md)
