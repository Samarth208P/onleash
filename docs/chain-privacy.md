# Privacy for Sepolia proofs

**The Sepolia parent is live.** The [registration at block 12428076](https://sepolia.etherscan.io/tx/0x21b91142926b0faed06fac4a91151133b2869d10d6878f6b42347c80fff45faa) restored `onleash.eth` on the current ENSv2 route. PublicNode and dRPC agreed on the owner, resolution, expiry, proxy implementations, owner-only root roles, six successful receipts and zero remaining MockUSDC allowance. [Deployment evidence](deployments/onleash-sepolia-2026-12-28.json) contains only infrastructure information.

**The pilot issuer can register available subnames.** A [separate grant at block 12428106](https://sepolia.etherscan.io/tx/0x0c8aa102e1b5d2a1364de2a631f15c57599a3d698bc20ee595fdd49276456a74) gave the issuer only `ROLE_REGISTRAR` on the new subregistry. It has no root role on the parent resolver. This permission persists until revoked and applies to all available labels. The issuer key can register a name outside the app, so restrict access to that key. To withdraw the grant, the owner can call `revokeRootRoles(1, issuer)` on the subregistry and verify the issuer's root roles are zero. Review existing children separately.

No historical subnames, endpoints, identities or approvals were copied. Before publishing a child, provision its isolated resolver and collect fresh participant approvals against the new addresses. Keep the parent key outside operational services.

## How to interpret the preflight

`pnpm chain:check` reads the root, the `.eth` route and the parent at one recent block and checks that the block hash stayed the same. `pnpm chain:preflight` includes the reason under `network.ens_parent`. Neither command needs a signer. [Deployment pins](../packages/identity/src/deployment.ts) reject a rollback to the retired route.

When the parent verifies and issuer and writer are configured, `network.ens_permissions` checks the owner, issuer, writer and total root role counts on both contracts. The signing command repeats this check for requests that include ENS binding. Any additional root delegation blocks those runs until the permission model is reviewed. This protects the app's signing path. Direct calls by a holder of the issuer key remain subject to the contract's registration rights.

| Result | Operator action |
| --- | --- |
| `ens_registry_changed_parent_unregistered` | The resolver returned to the retired route and no parent records were found there. Stop publication. |
| `ens_registry_changed_review_required` | Records exist on the retired route. Stop publication and review the route even if the old owner still matches. |
| `ens_root_unrecognized` or `ens_eth_registry_unrecognized` | Compare the new route with [ENS deployment records](https://docs.ens.domains/learn/deployments/). The verifier stops before querying an unknown registry. |
| `parent_chain_read_failed` | Check the RPC, chain, block freshness and canonical block hash. This result says nothing about ownership. |

Before changing the trusted deployment, verify parent custody, expiry, registry and resolver implementations, and the exact grants for issuer and writer. Rebuild the proposal, rehearse the new addresses on a fork and obtain fresh participant approvals. The signing command checks the parent before opening a combined run and again before broadcast. Withdrawal stays available during an ENS outage.

## Choose the minimum disclosure

| Workflow | What becomes public | Who can verify |
| --- | --- | --- |
| Ordinary connected work | Nothing from this chain integration | Authorized workspace members |
| Local audit batch | Nothing until explicitly anchored | Holders of an individual signed report, proof, trusted keys and root |
| Optional batch anchor | Single root, publisher address, contract, gas, block and timing | The public sees root inclusion. Report contents stay with authorized recipients. |
| Opt-in agent identity | Opaque ENS label, fixed ERC-8004 metadata, commitment, owner, issuer, writer, expiry, registry and resolver transactions | Public discovery establishes the binding. A private signed report connects it to an endpoint. |
| Opt-in account policy and individual receipt | Account and role addresses, contract permissions, randomized identifiers, expiry, result commitment, transaction graph and timing | Receiver with the signed report and independently trusted contract |

Choose off-chain work when address or activity correlation is unacceptable. A shared operator, funding source, broadcaster or recovery address can link otherwise unrelated records. Separate wallets alone do not guarantee unlinkability. Public transactions, including failed calls, may expose their inputs permanently. Withdrawal ends access and cannot erase history. See [Solidity's visibility guidance](https://docs.soliditylang.org/en/latest/security-considerations.html#private-information-and-randomness).

## Publication and verification

1. The API creates a random 32-byte opening in the same transaction as a new request for ENS binding or account policy. Idempotent retries preserve it. Existing requests without an opening cannot start new publications. Create a new request and collect new approvals. Do not retrofit a random value onto an existing account.
2. [Private bindings](../packages/identity/src/privacy.ts) use HMAC-SHA-256 with distinct purposes for the ENS reference, account reference, agent fields and result. The account reference selects the factory salt and receipt slot. The existing zero-value policy and receipt ABI remain unchanged. Retries for one request must use the original opening.
3. Use the local chain command's `predict` result for the proposed account and `resolver_reference` for isolated resolver preparation. Use the opaque resolver reference anywhere the older resolver helper expects a request UUID. Keep the actual request ID inside the application and local command. Never publish a mapping of the two. Historical bootstrap manifests and rejection evidence are fixtures from a different protocol version.
4. The participant reviews separate identity and account approvals. Only the fixed registration fields and the ENS binding and context are written. The context includes the opaque name, registry, token ID and commitment. Neither public record includes an A2A URL or the account role list. The account configuration itself still reveals its roles. The runtime verifies the research proof and recomputes the exact commitment before signing.
5. The authorized receiver verifies the report signature, audience, current checks, private binding, account, result and issuer status. The private `chain_opening` travels in a successful signed report. Signatures provide authenticity without encryption. Restrict downloads, webhook destinations, backups and logs. Never paste an envelope into public issues, block explorers or an untrusted verifier. The qualification retention job removes the opening when retiring the request. Recipients must apply their own retention policy.
6. Legacy discovery and existing signed reports remain readable subject to current chain checks. Legacy revocation can still use the original identifier while the request is present. New revocations use the private account reference. Archived permissions have already expired. Stop dispatch immediately on consent withdrawal even when the RPC is unavailable.

[validator0x](https://github.com/Samarth208P/validator0x) checks Ethereum address format and mixed-case checksums locally. Onleash requires the 0x prefix and rejects the zero address for user and operational addresses. Use different addresses for the operator, issuer, writer, executor, broadcaster, recovery authority and receipt organizer. Keep the parent administrator, receipt contract and governed account outside those roles. Address separation alone cannot prove independent key custody. The RPC provider can observe queried names and addresses, including balance checks during deployment preflight.

## Admission after a transfer or revocation

The [receiver](../apps/sample-portal/src/server/admission.ts) samples a recent Sepolia block and reads ENS ownership, ERC-8004 ownership, the governed account policy and the research receipt at that height. It checks the issuer's current run, then rechecks the block hash, evidence expiry and signature window. A head more than 90 seconds old or 30 seconds ahead of the receiver clock cannot unlock access. Unreadable or reorganized evidence returns a retryable error. A confirmed ownership mismatch withholds access.

This is a point-in-time decision. Recheck before each protected action. A name transfer and a token transfer are separate events. Neither transfers the old operator's consent. The [local transfer test](../packages/identity/test/publication-fork.mjs) moves a disposable token between test addresses, confirms the new owner from a second client and verifies that the old report fails while the ENS name is unchanged.

## Private batch evidence

[Audit batches](../packages/identity/src/audit-batch.ts) accept 2–256 signed qualification reports for one organization and reject duplicate runs. Supply trusted public signing keys separately. Each leaf binds the exact signed envelope, index and batch size using fresh private randomness. The tree follows [RFC 9162 section 2.1](https://www.rfc-editor.org/rfc/rfc9162.html#section-2.1) for SHA-256 domain separation and odd subtrees. A path proves inclusion only. It cannot prove completeness, accuracy of the original research or current admission.

From the repository root after `pnpm build:packages`, use paths in an access-controlled directory outside Git. The input is a JSON array of signed result envelopes. The keys file is a trusted JWKS. Replace placeholders with local values.

```sh
node packages/identity/scripts/audit-batch.mjs prepare <organization-uuid> <trusted-jwks.json> <reports.json> <new-private-proofs.json>
node packages/identity/scripts/audit-batch.mjs verify <organization-uuid> <trusted-jwks.json> <one-report-and-proof.json> <independently-obtained-root>
```

Preparation prints only the root and unsigned calldata. The private file contains one proof per input in order. Use a new output path and restrict its permissions. A verification file contains `{"report": <signed envelope>, "proof": <matching proof>}`. Send only the intended record and its proof to an authorized verifier. Rebuilding produces a different root. Retain the original proof for the approved evidence period.

[AuditAnchor](../contracts/src/AuditAnchor.sol) is an optional standalone contract with one authorized publisher. It accepts only a nonzero root and emits one event for its first inclusion. It has no hosted signer or deployment in this change. Before treating a root as anchored, independently verify the network, reviewed bytecode, publisher and finalized contract state. Never send private proofs or reports as transaction data.

### Verify a published batch

Use the first successful publication transaction. Repeated submissions of a recorded root produce no new event. Obtain a trusted JSON file separately from the report holder with these four fields.

| Field | Expected value |
| --- | --- |
| `chainId` | Number `11155111` |
| `contract` | Reviewed AuditAnchor contract address |
| `publisher` | Dedicated publisher address |
| `runtimeHash` | Lowercase 0x-prefixed Keccak-256 of the compiled runtime bytecode after inserting the immutable publisher at the compiler's reference offsets |

The [fork example](../packages/identity/test/audit-fork.mjs) derives the runtime hash from the compiled artifact. A hash supplied by the report holder or copied from the unverified contract cannot establish provenance. Use an archive-capable Sepolia endpoint via `LEASH_SEPOLIA_RPC_URL` or the default PublicNode endpoint.

```sh
node packages/identity/scripts/audit-batch.mjs verify-anchored <organization-uuid> <trusted-jwks.json> <one-report-and-proof.json> <trusted-deployment.json> <publication-tx-hash>
```

The [verifier](../packages/identity/src/audit-anchor.ts) checks the transaction receipt, emitting contract, publisher, event, finalized height, bytecode, recorded root and canonical block hash. It verifies the signed report and path locally. The RPC sees public transaction and contract queries, including the batch root, plus network metadata. It never needs a request ID, organization ID, private salt, sibling path or signed report. The verifier relies on the RPC's chain view. For sensitive audits, compare results using independent providers. A pending transaction, missing archive state or failed verification exits nonzero.

For low-volume use, collect reports into scheduled batches so the publication time reveals less about individual work. Suppress undersized batches. Keep audit signing separate from the ENS administrator. Plan retention for proofs before enabling any public deployment.

## Local verification

Use disposable keys and databases. No user wallet is needed. With Foundry on PATH, `pnpm demo:local` uses a synthetic parent on a local fork of current Sepolia state. It uses loopback PostgreSQL and accepts a disposable `TEST_DATABASE_URL` on `127.0.0.1`. The [fork fixture](../contracts/fork-test/LocalIdentityAccount.t.sol) uses [ENS deployment revision 7afb2f0](https://github.com/ensdomains/contracts-v2/tree/7afb2f067c3dc5191bdd307824b22fbf10871abf/contracts/deployments/sepolia) and compares the complete ERC-8004 URI with the approved projection. Local evidence under `.leash/demo` includes private verification material. Keep it out of public logs and Git.

With the contracts and packages built, the first command starts from the new registration block. The second starts from the earlier empty registry and replays the six registration transactions and the issuer grant locally, checking receipts, fees, timestamps, permissions and allowance.

```sh
node packages/identity/test/governance-fork.mjs --historical-identity --with-identity --with-rejection-proof
node packages/identity/test/governance-fork.mjs --restore-parent --with-identity --with-rejection-proof --with-audit
```

The fixture reads archived Sepolia state and writes only to a local Anvil instance. It simulates the pilot issuer registering an available label, then checks the specific contract errors for attempts to grant itself administration, remove the owner's registrar role, or edit the parent description. Those simulations require no issuer key. Independent custody, traffic correlation testing and third-party review remain open.

## Next experiments

1. **Detect permission changes before the next login.** Monitor the two public ENS contracts for role changes and recheck root roles on a second provider. On disagreement, pause new publications and show the last matching block to the operator. Test with an extra registrar on a fork. Keep subscriptions scoped to project contracts so they reveal no list of customer wallets.
2. **Recover uncertain transactions from their effects.** Compare journaled hashes and nonces with a finalized block and the expected state change. Distinguish a mined original, a competing replacement and a missing receipt. Rehearse a replacement with a different recipient. A consumed nonce alone must never mark an operation successful or trigger an automatic retry.
3. **Let an organization detect missing audit periods.** Give the organization a private signed manifest linking each period to its predecessor and the corresponding published batch root. A verifier holding the latest trusted checkpoint can detect a missing middle period. Test deletion and reordering. Keep the sequence, organization and counts private. A continuous sequence cannot prove that every event was collected.
