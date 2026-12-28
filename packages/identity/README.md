# @leash/identity

Owner: sam. EIP-191 EOA and Ed25519 agent challenges, signed result verification, ENSv2/ERC-8004 publication/readback, deterministic Bloxchain provisioning, restricted policy configuration/readback and durable signed-transaction execution. The [pilot](../../docs/deployments/onleash-qualified-agent.json) records a historical deployment. Verify current parent routing before any new publication.

The [operational bootstrap evidence](../../docs/deployments/onleash-operations-live.json) records eight verified public transactions for the reviewed receipt, isolated request resolver, narrow issuer grant and dedicated sender reserves. The [exact-capability wallet bridge](../../docs/operational-wallet-rpc.md) is available for separately approved request operations; bootstrap completion does not establish agent qualification.

Before wiring a signer, read the [identity and governed-account plan](../../docs/identity-and-accounts/README.md).

Read the [privacy guide](../../docs/chain-privacy.md) before using any chain helper. The current ENS route is blocked. Deployment constants and older public records are historical evidence. New publication uses an opaque name, a fixed ERC-8004 profile and a commitment. Public discovery returns the owner, token and commitment. A receiver needs the signed report and its opening to match the endpoint and account.

For new requests call `chainPrivacy(requestId, opening)` using the server-generated opening. Pass `identityId` as the fourth argument to `onleashIdentityConfig` and as the resolver reference below. Pass the original request ID and opening to `identityPublication` and `registerIdentity`. Never expose the opening to a public RPC or publish an application request UUID. Old previews cannot authorize this format.

`onleashRequestResolver(requestId)` predicts the resolver without network access. `isolatedResolverDeployment(requestId, writer)` returns unsigned factory calldata granting only text writing to the dedicated writer and text-role administration to the parent administrator. It gives neither upgrade nor link authority. The instance must never be reused for another request: ENSv2 resolver permissions are not scoped by name. No grant is made on the parent's shared resolver. See the [ENS resolver permission model](https://docs.ens.domains/ensv2/permissioned-resolver/).

The current pilot uses one configured writer across requests. That key can edit every isolated resolver assigned to it; separate instances alone do not provide independent tenant custody. The fork's cross-resolver denial check uses distinct writer keys. Production tenant isolation requires independently scoped writers and custody review.

After building the package, use `node scripts/with-env.mjs identity-read node packages/identity/dist/cli.js resolve <child.onleash.eth>` from the repository root for a read-only name lookup. The CLI exits nonzero for a missing or mismatched identity or when the network is unavailable.

From the root run `pnpm chain:check` for a read-only parent check using the public Sepolia RPC. Optional `LEASH_SEPOLIA_RPC_URL` selects another HTTPS RPC (loopback HTTP allowed for local tools). No ENS/Bloxchain API key is needed. The command exits nonzero on failure or outage. CCIP-Read is disabled. Observations expire after five minutes. See the [current deployment](../../docs/deployments/onleash-sepolia-2026-12-28.json) and [local replay instructions](../../docs/chain-privacy.md). Run `pnpm exec vitest run packages/identity/test/onleash.test.ts` for unit checks.

## Deployment preflight

Run `pnpm chain:preflight` from the repository root after building to inspect configured operational roles and current public infrastructure without a wallet. Configure the root `.env` using the [root environment example](../../.env.example). The scoped loader passes only the identity-read configuration. This command never requests a signature or broadcasts a transaction. It returns a JSON report and exits nonzero when configuration is blocked or a chain observation is unavailable.

The command reads `LEASH_ENS_ISSUER_ADDRESS`, `LEASH_ENS_WRITER_ADDRESS`, `LEASH_EXECUTOR_ADDRESS`, `LEASH_BROADCASTER_ADDRESS`, `LEASH_RECOVERY_ADDRESS`, `LEASH_RECEIPT_ADDRESS`, `LEASH_RECEIPT_ORGANIZER`, and `LEASH_MAX_FEE_WEI`. These public settings belong to the approved signing environment; a hosted API need not have signing authority. The RPC uses `LEASH_SEPOLIA_RPC_URL` or the public Sepolia default. No key is needed or read. A receipt organizer is the reviewed deployment's immutable organizer, not the participant operator by assumption.

`inspectIdentityDeploymentConfig(config)` is a pure validation helper. `checkIdentityDeployment({ config, client })` adds parent provenance, pinned ERC-8004 proxy/implementation, Bloxchain factory/template, receipt code/organizer and nonzero sender-balance observations. Reads are pinned to one recent block and invalidated if its hash changes. Missing values, reused account roles and use of the parent administrator as an operational authority block the preflight. An optional `operator` in the library config checks separation and funding for that participant as well.

Report `scope` is always `deployment_prerequisites`; `status` is `blocked`, `unavailable` or `observed`. Each check distinguishes `configuration` from `network` and includes a stable ID, reason and next action. An `observed` report establishes only these prerequisites. It does not verify issuer/writer grants, reviewed receipt bytecode, enough gas for a particular operation, a published agent, consent, an account policy or admission. The existing request-bound publication preflight and separate operator approvals still gate execution. Public allowed/rejected transactions and independent receiver verification remain required. Reports expire in five minutes. RPC errors and invalid configuration values are never included in the report.

Validate with `pnpm exec vitest run packages/identity/test/readiness.test.ts packages/identity/test/onleash.test.ts`.

From root: `pnpm build:packages`, `pnpm --filter @leash/identity typecheck`, `pnpm test`, and `pnpm --filter @leash/contracts test` (Foundry required). Package exports compiled ESM with NodeNext `.js` imports; types come from `dist`. Rebuild after source changes. The explicit `development` condition exposes source for tools that support it. This package uses Node crypto and must not be imported into browser client bundles. `@leash/shared` remains browser-safe.

Functions accept explicit config and viem clients, not global environment variables. Use `createIdentityClient(rpcUrl)` for bounded Sepolia RPC with CCIP-Read disabled. `identityPublication`/`accountPolicyDigest` produce the exact proposed publication/policy for approval. Persist the operator's approval before calling `registerIdentity`, `provisionGovernedAccount` or `configureReceiptPolicy`. Request-level repository consent is not approval to publish metadata or configure an account.

`createJournaledExecutor` needs a persistent `TransactionJournal`; the API provides `postgresTransactionJournal`. It decodes each signed transaction, recovers the sender and checks the chain, nonce, fee quote, gas, destination, calldata and value before journaling. Only legacy and EIP-1559 transactions with no access list are supported. The journal reserves nonces under a sender lock. A caller-supplied authorization check runs immediately before each broadcast or retry. The identity owner, parent issuer and resolver writer are explicit. Their addresses and the chain ID are bound into the publication approval digest. Before a fresh mint, publication simulates minting, child issuance and both resolver writes with their assigned senders. This checks the exact calls and grants at one block, without spending faucet funds. A predicted token ID can change before mining, so publication checks the actual registration key again if the mint assigns another ID. Simulations cannot guarantee future permissions. A resumed journaled mint skips the fresh preflight because its child may already exist. See the [ENS registry permissions](https://docs.ens.domains/ensv2/permissioned-registry/) and [resolver permissions](https://docs.ens.domains/ensv2/permissioned-resolver/) before assigning signer access. Use a distinct broadcaster for policy submissions; the operator supplies EIP-712 configuration signatures through `signConfiguration`. Never turn operator-wallet challenges into transaction approvals. See [chain integration](../../docs/chain-integration.md) for recovery, custody and remaining live gates.

`createChallenge` creates request/audience/role/expiry-bound text. `verifyChallenge` only verifies cryptography; callers must atomically consume the stored challenge (the API does). EOA proof is not ERC-1271 smart-account control. Agent proof additionally requires a real endpoint verifier. `createResultSigner` signs exact encoded bytes. `verifyEnvelope` verifies authenticity only; `verifyResult` also enforces expected organization/request, current expiry, per-check freshness and the receiver's required checks. Fetch JWKS from a trusted configured Leash origin; never accept a key embedded by a sender. Receivers deduplicate webhook delivery IDs durably.
## Governed research receipts

`predictGovernedAccount(client, requestId, operator)` obtains the deterministic clone from the pinned Sepolia factory. For new requests use the opaque `accountId` instead of the internal UUID in the prediction, policy, receipt and withdrawal helpers, including `readAccountPolicy(client, account, policy, requestId)`. It checks the predicted address, ERC-1167 implementation, factory lineage, role membership, executor and relay grants, permitted target, hooks and timelock at one block. A policy observation expires after five minutes.

The receipt helpers accept separately scoped signers. `authorizeResearchReceipt` requires the receipt organizer and a verified policy. `submitGovernedReceipt` requires a granted, unexpired request, a randomized result commitment and the restricted executor's typed signature. The broadcaster sends the zero-value transaction. `readResearchReceipt` compares the immutable hash and current request permission at one block. Supply the trusted receipt deployment and the expected research hash for admission. `revokeResearchReceipt` allows the original organizer to withdraw authorization even when the participant consent has expired. Revocation preserves the public hash and prevents it from passing a new receipt check.

With Node 22, Foundry on PATH and workspace dependencies installed, run these from the repository root:

```sh
pnpm --filter @leash/contracts build
pnpm --filter @leash/identity... build
node packages/identity/test/governance-fork.mjs
# Also exercise the production chain command with disposable PostgreSQL state.
pnpm db:up
pnpm --filter @leash/api... build
node packages/identity/test/governance-fork.mjs --with-db
```

The smoke forks recent public Sepolia state into a fresh local Anvil process. It uses temporary funded actors on loopback. It needs read access to a public RPC and neither loads participant keys nor broadcasts to a public chain.

The SQL-backed run uses the participant consent and policy approval HTTP endpoints with real signatures. It seeds the agent record and a qualifying research digest, runs the chain command against the local fork, verifies the operation count after a receipt retry and withdraws both consent and the on-chain permission. The temporary database schema is removed at exit.
