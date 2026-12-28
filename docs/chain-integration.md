# Identity and governed execution

For the current implementation and signer commands, see the [identity and governance operating guide](identity-governance-operations.md). Historical deployment evidence below remains scoped to the stated network and dates.

**The [current Sepolia parent](deployments/onleash-sepolia-2026-12-28.json) resolves to its owner.** The pilot issuer holds registration-only rights. Each new agent still requires an isolated resolver and participant approvals. See [Sepolia privacy and test evidence](chain-privacy.md). The [old parent](deployments/onleash-sepolia.json), [qualified agent](deployments/onleash-qualified-agent.json) and [policy rejection](deployments/onleash-policy-rejection.json) document a historical pilot. Do not reuse them as templates for customer records.

## Live parent integration

`packages/identity/src/onleash.ts` owns runtime configuration for the parent. `pnpm chain:check` verifies live owner/expiry, resolver and subregistry pointers, factory provenance and resolved address at a single block. The API enables read-only `ens_resolution` when `LEASH_SEPOLIA_RPC_URL` is set. It rejects names outside the direct `*.onleash.eth` namespace and checks the binding against the supplied agent and its private opening for new records. A parent check is not an agent check, and discovery is not proof of approved ERC-8004 metadata or endpoint reachability.

The deployer is `0x2f35EBB0142Bf8195D599a46257D1dC9C6d49434`. Sam controls the dedicated faucet-only wallet; its key remains encrypted outside Git and the API. Recovery of this local key depends on the original Windows account/profile; a portable recovery workflow is not implemented. It is the parent administrator, not an agent executor or Bloxchain recovery key. [Configuration inventory](required-configuration.md) lists active variables and future GitHub/model/hosting requirements. No secret is needed for public RPC reads.

## Research and version boundary

Research checked 2026-12-04 against primary documentation and installed source:

- [ENSv2 architecture](https://docs.ens.domains/ensv2/overview/): hierarchical registries, permissioned resolvers and Universal Resolver V2. Code requires an explicitly configured parent registry/resolver and `isENSv2()`; it does not substitute ENSv1.
- [ENSIP-25](https://docs.ens.domains/ensip/25/): registration keys use the ERC-7930 interoperable registry address, not the ERC-8004 `eip155:chain:address` string. A nonempty value is sufficient; writers use `1`.
- [ENSIP-26](https://docs.ens.domains/ensip/26/): legacy identities expose an endpoint. New identities omit that field and use a commitment in `agent-context`. Payment preferences are outside scope.
- [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004): `register(string agentURI)` and the `Registered` event, with ownership/token-URI readback. No reputation/validation registry is claimed. Standards are drafts; recheck compatibility before live deployment.
- [Bloxchain official manifest](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/main/official-deployed-addresses.json): installed contracts **2.0.0**, SDK **2.0.2**, viem **2.58.8**. SDK helpers resolve official addresses/gas. Local tests execute the installed Solidity with real EIP-712 signatures.

| Pinned Sepolia configuration | Value |
| --- | --- |
| Chain ID | `11155111` only |
| BasicFactory | `0xd0b7fb73518a6f02a06213c909ecb9f410c48da8` |
| Shared BasicAccount implementation | `0xcd82b509a099b69e612ebc8c20bbe9f900b17402` |
| Manifest family / factory gas overlay | `createx-v1.1.0` / `100000000` via SDK |
| Local Solidity | `0.8.35`, Cancun, optimizer 200, via IR |
| Foundry / OpenZeppelin | `v1.10.1` / `5.6.1` |

These Bloxchain addresses are upstream addresses, not our account. The verified ENS parent/subregistry/resolver/Universal Resolver are configured in `ONLEASH_SEPOLIA`; the discovery check pins the upstream Sepolia ERC-8004 registry. The pilot account does not confer authority on another request. Verify bytecode, permissions, ABIs, current parent lifetime and faucet balance before further deployment. Reconcile changed upstream manifests deliberately.

## Publication and readback

New requests use [private references](chain-privacy.md) and a fixed public registration schema. Publication requires a separate approved digest and the correct resolver. The API and runtime keep the endpoint private and authorized receivers verify the commitment using their signed result. The reviewed ERC-8004 registration, ENS issuance, binding and context take four journaled transactions. Verify the owner, URI, expiry and resolver at one block. An unexpected endpoint on a new identity fails resolution.

## Ownership, permissions and recovery

Four distinct addresses are bound into `accountPolicyDigest`:

- **Operator:** administrator and owner of the identity/name; signs configuration through their wallet. Leash never accepts their personal private key.
- **Executor:** signs the permitted `submitReceipt(bytes32,bytes32)` action only, with no administration rights. Distinct from HTTP signing and payment keys.
- **Broadcaster:** broadcasts the executor's signed action, without permission to sign a new receipt. Uses a dedicated faucet-funded test key.
- **Recovery:** separate operator-controlled recovery authority; policy readback checks its address and one-day timelock. The operator must maintain backups and understand the upstream recovery procedure before deployment/funding. No recovery UI or operational drill exists yet.

Bloxchain rejects assigning signing and broadcasting for the same selector to one role. The tested policy separates signing action 3 and broadcasting action 6. The guard restricts the receipt selector to the configured contract. Operator-signed configuration is broadcast separately; each receipt requires exactly one matching successful inner execution. Outer transaction success alone is insufficient.

`readAccountPolicy` checks factory lineage, owner/recovery, timelock, roles, wallets, allowed functions/actions/targets and guard hooks. A block change during SDK reads yields unavailable, requiring a fresh coherent observation. ENS binding/resolution, wallet control and account policy remain separate checks.

`ResearchReceipt` lets its immutable organizer authorize a contract account per request/expiry, revoke it, and accept a nonzero hash only from that account. Identical replay is idempotent; conflicting replacement fails. Integration must verify Bloxchain lineage before organizer authorization; the receipt itself does not certify lineage. No report text is on-chain.

## Retry, nonce and custody boundaries

`createJournaledExecutor` and the PostgreSQL journal serialize sender nonce reservations, cap fees/gas, require Sepolia/zero value, and persist signed bytes before broadcasting. Retry rebroadcasts identical bytes and reconciles the same hash. `resume(operationId, approvalDigest)` restores existing signed configuration after a crash. `confirmIntent` verifies sender, destination, calldata, value, chain and receipt with two confirmations.

Use a dedicated faucet-only wallet and this journal as its sole nonce allocator. Signers are injected; private keys never enter the journal. Signed transaction bytes are sensitive authorization material: restrict database/backups and never log them. Restoring/loss of the journal requires on-chain nonce/receipt reconciliation; never blindly reset nonce counters. Expired inner signatures, exhausted faucet funds and stuck fees need explicit operator recovery. Automatic fee replacement, deeper reorg monitoring and key rotation are not implemented.

API adapters time out after 15 seconds; chain confirmation can take longer. Real adapters must durably submit/reconcile by operation ID and honor cancellation; timeout does not mean nothing was broadcast. Runtime `integrations.ts` has no chain signer. Zero real-money spend remains mandatory.

## Evidence and next owners

The [local identity and account MVP](identity-and-accounts/README.md) exercises the upstream deployments on a fork and checks a signed request result. No public transaction is sent. Local Foundry tests instantiate the pinned Bloxchain factory/account, sign configuration, execute a permitted receipt, reject a forbidden target and reject agent administration. Separate receipt tests cover authorization/expiry/revocation/idempotency and fuzzed callers. TypeScript chain-client doubles test sequencing, readback failure and recovery; these are not network evidence.

Before a new pilot, verify the canonical parent route, issuer grants, signer custody and approved role separation. Keep private request IDs, mappings, proofs and account details out of public evidence. Record only the minimum approved public references.
