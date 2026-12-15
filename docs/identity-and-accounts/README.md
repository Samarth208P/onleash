# One discoverable agent and one governed action on Sepolia

For the current implementation and signer commands, see the [identity and governance operating guide](../identity-governance-operations.md). Historical deployment evidence below remains scoped to the stated network and dates.

Local implementation and hosted integration plan for Sam and Djay · 4 December 2026

Read this alongside [implemented chain helpers and custody limits](../chain-integration.md). The typed approvals, separate signer roles and local end-to-end demonstration keep the public HTTP contract unchanged.

## Local evidence and commands

Use Node 22.16+ within Node 22, pnpm 11.9.0, Docker PostgreSQL, Forge 1.10.1 on PATH and OpenSSL. Git for Windows' bundled OpenSSL is also supported. Install the frozen lockfile, then run these commands from the repository root.

```sh
pnpm db:up
pnpm demo:local
```

Use `pnpm demo:review` for interactive approval of each preview. Declining stops the execution run. The automated demonstration signs the same previews with disposable wallets.

1. One organizer request and operator are used throughout. A loopback HTTPS agent serves a bounded research skill for two files from the public checkout. The receiving client trusts only its temporary certificate for this connection.
2. Forge pins a recent Sepolia block for both preview and execution. To reproduce an older run, set LEASH_FORK_BLOCK to its decimal block number and use an RPC that serves that history. A local preflight predicts the governed account and prepares the temporary name registry and resolver. The operator signs separate publication and policy approvals for that exact intent. PostgreSQL checks eligibility, expiry and replay.
3. The execution simulation starts from the same block. It publishes the approved URI, resolves the ENS name, endpoint and account context, permits the receipt and rejects a different target. The receiving client obtains a fresh signed response from the resolved endpoint and compares the research digest to the accepted receipt.
4. The API worker signs the result. A receiving verifier checks all seven requested outcomes, the organization, request, freshness and signature. The console prints the location of a Markdown report and signed JSON evidence before closing the endpoint and removing the temporary schema.

The local fork retains the Sepolia chain ID to exercise the intended signer and registry formats. No transaction is broadcast. The public parent administrator, hosted Supabase and live signing are unused. The local demo does not verify request-bound GitHub access, a hosted model or a publicly accessible runtime. The public RPC must serve the pinned block. For a narrower check, `pnpm demo:approvals` exercises only the approval boundary with fixture addresses. `pnpm demo:fork` exercises the protocol contracts alone.

## Outcome and boundaries

For one organizer request and one public GitHub research agent, the participant approves exactly what will be public and exactly what their agent can execute. A second application starts with the ENS name, independently resolves the agent and account, contacts the real endpoint and checks a research receipt. Run everything on chain 11155111 with faucet funds. Defer payments, reputation, validation registries, arbitrary tools, existing-agent support and mainnet. Keep private reports, repository access credentials and operator authentication in the backend.

## Technology decisions and evidence

- Use the upstream [ERC-8004 identity registry](https://github.com/erc-8004/erc-8004-contracts/tree/b9e466c250744a7e06b13dff9d3c2844ed64f825) and the existing viem client. The canonical agent reference is chain ID, registry and token ID. Read the mint event, owner and token URI. The [draft standard](https://eips.ethereum.org/EIPS/eip-8004) gives the reserved agentWallet field a payment purpose. Do not substitute it for policy verification or store a payment wallet for this demo.
- Use a direct agent subname under the existing Sepolia parent and the [ENSv2 registry hierarchy](https://docs.ens.domains/ensv2/overview/). Verify the name-to-registry association using [ENSIP-25](https://docs.ens.domains/ensip/25/) with the interoperable registry address and agent ID. Verify the reverse association from the approved registration file. Use [ENSIP-26](https://docs.ens.domains/ensip/26/) for discovery. Advertise A2A only after the endpoint serves the agreed protocol. A successful DNS/ENS read alone cannot pass the runtime check.
- Use the installed Bloxchain contracts 2.0.0 and SDK 2.0.2, the official BasicFactory and a deterministic BasicAccount per request. The [pinned deployment manifest](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/a7fd898759a3c3e39256caada302718494696967/official-deployed-addresses.json) distinguishes Ethereum Sepolia's gas overlay from other networks. Preflight exact calldata, sender, gas cap and faucet balance before signing. A block gas limit does not establish a transaction will succeed.
- Reuse the existing ResearchReceipt contract, PostgreSQL transaction journal and Ed25519 report signature. PostgreSQL holds consent, operation state and reconciliation evidence. The receiving portal can read discovery, account permissions and receipt events independently. Runtime quality and GitHub access remain off-chain observations.

### Read-only infrastructure verification

At [Sepolia block 12270418](https://sepolia.etherscan.io/block/12270418), the upstream identity registry at 0x8004A818BFB912233c491871b3d84c89A494BD9e returned true for ERC-721. Its EIP-1967 implementation slot pointed to 0x7274e874ca62410a93bd8bf61c69d8045e399c02, which had bytecode. The factory at 0xd0b7fb73518a6f02a06213c909ecb9f410c48da8 and account template at 0xcd82b509a099b69e612ebc8c20bbe9f900b17402 both had bytecode. From the repository root, run `node docs/identity-and-accounts/check-sepolia.mjs` with Node 22. The [read-only diagnostic](check-sepolia.mjs) uses a public RPC and requires no key. It reads a safe block, checks all four addresses and fails if the registry implementation changes. A separate run passed at block 12270367. This check establishes infrastructure availability only. It neither exercises mint permissions nor deploys a onleash account.

## Build in three reviewable changes

| Change | Owner and dependencies | Acceptance |
| --- | --- | --- |
| 1. Approval and signer boundary | Sam designs the API/storage proposal with djay before changing shared types. Djay supplies the real authenticated operator flow and the screens. | Two independently signed, expiring approvals bind request, organization, signer, chain, nonce and purpose. The publication preview shows the exact public fields and the policy preview shows the roles, target and function. Reject replay across requests or chains and changed content. An ordinary consent signature, expired approval or missing signer produces no transaction. |
| 2. Resumable on-chain provisioning | Sam owns the worker, identity helpers, Bloxchain adapter and receipt deployment. Requires change 1, authorized parent issuer, reachable endpoint, funded test signers and verified factory/registry. | Predict the account and verify deployed lineage, owner, broadcaster and recovery. Configure and read back only the approved policy. Register the approved identity and child name, write approved records, and verify both directions at a pinned block. Crash after submission but before DB acknowledgement must reconcile to the same hash, token, account and name. |
| 3. Independent demo and evidence | Djay owns the runtime receipt tool and receiving portal. Sam supplies the readback, transaction and receipt evidence. Both run the hosted scenario. | Discover from the name alone. Verify receipt authorization for this request and expiry. Execute one permitted receipt and record a mined rejected operation with the same restricted executor. Decode the account's inner result and confirm receipt state. Refresh reflects changed permissions or expired records. Dashboard distinguishes failed, unavailable and stale. |

### Implementation detail that changes the order

The merged baseline uses the operator as sender for every transaction, including child issuance. The local signer implementation assigns minting to the operator, child issuance to the issuer and text writes to the resolver writer. Ownership of an agent identity gives no automatic permission to issue children under onleash.eth. Inspect actual parent grants. Prefer a dedicated issuer authorized only for the required issuance, with the participant set as child owner. Verify which signer may write records on the deployed permissioned resolver. Keep the parent administrator out of the application. If the deployed hierarchy cannot grant the required narrow rights, require a separately approved issuance operation and leave automated issuance disabled. Test with different issuer and operator addresses.

The [ENS guide to issuing subnames](https://docs.ens.domains/ensv2/subnames/) documents a second boundary. Text setter permissions on a shared resolver can span multiple names. Do not grant a participant a shared resolver role assuming it is isolated to their name. Before enabling participant edits, demonstrate isolated authority with two names or use a resolver dedicated to the applicable owner.

The operator wallet owns the identity and administers the account. The agent executor signs only the permitted receipt action. A separate broadcaster relays it and a separate recovery authority uses the approved timelock. The HTTP signing key is independent. Do not import an operator wallet key into the worker. Decide how interactive wallet transactions enter the journal before building an unattended provisioning loop. If the governing account address is public metadata, derive it first and include the exact address and all public role fields in the participant's preview. Verify actual deployment before reporting it.

### Completion evidence

Record the chain ID, observed block/hash, registry and implementation, token ID, ENS name, expiry, account, receipt contract and transaction hashes. Report separate outcomes for name binding, resolution, endpoint control and policy enforcement. A confirmed outer transaction may contain a rejected inner action. A simulation or an RPC preflight rejection is not a mined demonstration. Re-read ownership and policy after a transfer, revocation or upgrade; stop on unexpected lineage or signer changes. If faucet funds or hosted capacity run out, pause. Do not fall back to paid infrastructure.

## Ownership and contribution record

Sam owns the backend, identity package and contracts. Djay owns the participant flow, organizer dashboard, receiving portal, GitHub/operator adapters, bounded agent runtime, qualification and receipt tool. Both review shared schemas and the hosted flow.

Djay contributed to the initial work split in [PR #1](https://github.com/Samarth208P/onleash/pull/1) and added the participant setup page, server-side API client, wallet connection, request-specific consent signing, wallet challenge, GitHub step and remaining-action messages in [PR #5](https://github.com/Samarth208P/onleash/pull/5).

## Rehearsal notes

Run `pnpm demo:review` to inspect the two previews interactively before testing request-bound GitHub authorization and governed execution locally. Keep live signing disabled until the operator and separate recovery authority approve the exact configuration.
