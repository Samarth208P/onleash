# Bloxchain integration feedback

Updated: 2026-12-06. **onleash** uses `@bloxchain/sdk` `2.0.2`, `@bloxchain/contracts` `2.0.0`, and `viem` `2.58.8` on Sepolia (chain ID `11155111`). This document records real engineering observations from our Foundry integration suite, disposable Sepolia fork tests, and our live end-to-end Sepolia qualification run.

**Builder Feedback Form:** submitted on 2026-12-06 by `@SamPy4X` (X) with links to [this repository](https://github.com/Samarth208P/onleash) and `FEEDBACK.md`.

## What we built

onleash gives each qualified AI agent a non-custodial, governed Bloxchain `BasicAccount` deployed from the official Sepolia `BasicFactory` (`0xd0b7fb73518a6f02a06213c909ecb9f410c48da8`), separating authority across four distinct keys so no single key holds unchecked control:

- **Operator** (`0xab666b18dBAE69184EAc3170EDfA1228837EDC53`): owns and administers the account via `GuardController` and `RuntimeRBAC` EIP-712 meta-transactions.
- **Restricted Executor** (`0xE6C7F9dB1a00150eD0c6B0E154Dd1479442A67aD`): only granted `TxAction.SIGN_META_REQUEST_AND_APPROVE` (`1 << 3`) for `submitReceipt(bytes32,bytes32)` targeting the whitelisted `ResearchReceipt` contract (`0xFc72673D3D78BD929FccBAF3d6A32BC07D98303A`).
- **Broadcaster** (`0xDbe0233207F843564a7Ba162cd676FE06F6225D8`): only granted `TxAction.EXECUTE_META_REQUEST_AND_APPROVE` (`1 << 6`) to relay signed requests—it cannot sign a receipt.
- **Recovery** (`0xA4781C792c56D9A0D43f13D97307C5E698A11CC1`): separate recovery authority behind a 1-day (`86400s`) timelock.

`ResearchReceipt` authorizes only the governed account (`account.code.length > 0`), never the agent's raw EOA. Before admitting the agent, our receiving portal independently audits factory lineage (`isClone` + ERC-1167 runtime bytecode), role bitmaps, target whitelists, and hooks at a single block (`readAccountPolicy`).

## Live Sepolia evidence & gas profile

Recorded end-to-end on Sepolia on 2026-12-05 ([qualified agent manifest](docs/deployments/onleash-qualified-agent.json), [rejection record](docs/deployments/onleash-policy-rejection.json), [live evidence UI](https://onleash-pearl.vercel.app/evidence)):

- **Governed account:** [`0x2aB9A61374476420A5Af7b86FB0aFa5bF2CC6a81`](https://sepolia.etherscan.io/address/0x2aB9A61374476420A5Af7b86FB0aFa5bF2CC6a81)
- **Permitted action:** [`0x5d2929229026b8fd236e8959310955a380b0655de4114155d7de4c94beffd253`](https://sepolia.etherscan.io/tx/0x5d2929229026b8fd236e8959310955a380b0655de4114155d7de4c94beffd253) — mined with exactly one `COMPLETED` inner execution (`readInnerOutcomes`).
- **Rejected action (on-chain guardrail proof):** [`0x7e8dc19f7f03bf03c88971aa54847cab36816559b67154cc3dccf1b3aaeae91e`](https://sepolia.etherscan.io/tx/0x7e8dc19f7f03bf03c88971aa54847cab36816559b67154cc3dccf1b3aaeae91e) — scripted negative test using the same restricted executor and broadcaster calling a non-whitelisted target (the operator address). Mined in block `12277394` and reverted on-chain by Bloxchain with `TargetNotWhitelisted` (also verified via block replay).
- **Total operational fees:** `0.000049737254030218` test ETH across all 10 operational transactions.

| Step | Gas used | Notes |
| --- | ---: | --- |
| Create governed account (`cloneBloxDeterministic`) | 76,742,667 | Within SDK's 100M Sepolia factory overlay |
| Configure guard (register function + whitelist target) | 5,313,457 | `guardConfigBatchRequestAndApprove` |
| Configure roles and action bitmaps | 14,284,781 | `roleConfigBatchRequestAndApprove` |
| Submit receipt through governed account | 1,623,659 | `requestAndApproveExecution` (`COMPLETED`) |
| Rejected non-whitelisted call (reverted) | 110,483 | Reverted with `TargetNotWhitelisted` |

## What worked well

1. **Official deployment manifest & network gas helpers:** Resolving `BasicFactory` and definition contracts via `@bloxchain/contracts/official-deployed-addresses.json` + `resolveOfficialNetwork` / `basicFactorySendGasLimit` eliminated manual address hunting. Account creation used `76.7M` gas—standard `eth_estimateGas` or a generic cap would have failed without the SDK's `100M` Sepolia factory gas overlay.
2. **Protocol-level anti-collusion (`ConflictingMetaTxPermissions`):** Attempting to give one role both signing and broadcasting permissions for the same selector reverted on-chain. That guardrail forced a cleaner architecture with distinct executor and broadcaster keys.
3. **Inspectable on-chain policy & lineage:** Exposing `BasicFactory.isClone`, `getSupportedRoles`, `getAuthorizedWallets`, `getActiveRolePermissions`, `getFunctionWhitelistTargets`, `getHooks`, and `getTimeLockPeriodSec` let our verifier cryptographically prove account governance state at read time instead of trusting off-chain setup logs.

## Friction points & concrete suggestions

1. **Outer tx success ≠ inner execution success (plus `eth_estimateGas` trap):** A mined `guardConfigBatchRequestAndApprove`, `roleConfigBatchRequestAndApprove`, or `requestAndApproveExecution` transaction can succeed at the outer EVM level while the inner operation cancels or runs out of gas—and `eth_estimateGas` can still pass when the account catches an inner OOG. We had to explicitly supply a `30M` outer gas ceiling (`15M` inner) and enforce `assertInnerSuccess` + `readInnerOutcomes` requiring `inner.length === 1 && inner[0].status === TxStatus.COMPLETED`.
   - **Suggestion:** Document the outer-vs-inner failure and `eth_estimateGas` caveat prominently in the SDK quickstart, with a snippet showing both `assertInnerSuccess` and `readInnerOutcomes`.
2. **Protocol role hash mismatch & multi-contract meta-tx setup:** Wiring `GuardControllerDefinitions`, `RuntimeRBACDefinitions`, `handlerForSelectors`, `TxAction` bitmaps (`1 << 3` vs `1 << 6`), and EIP-712 `protocolVersion()` took heavy iteration. Additionally, SDK `2.0.2` exported text-encoded role labels while deployed `EngineBlox` stores `keccak256` hashes (`OWNER_ROLE`, `RECOVERY_ROLE`, `BROADCASTER_ROLE`), so we had to hash those names manually during policy verification.
   - **Suggestion:** Export the `bytes32` role hashes directly from `@bloxchain/sdk` and publish a minimal end-to-end "1 restricted executor + 1 broadcaster + target whitelist + policy readback" starter.
3. **`predictClone` parameter ergonomics:** `BasicFactory.predictClone(owner, owner, 0n, salt)` takes different arguments from `cloneBloxDeterministic(operator, broadcaster, recovery, timeLock, 0n, salt)` because `broadcaster`/`recovery`/`timeLock` are initialized post-clone rather than folded into the `CREATE2` salt.
   - **Suggestion:** Clarify in `BasicFactory` NatSpec and SDK docs which inputs determine the deterministic clone address vs. post-clone initialization.
4. **Multi-call policy reads across block boundaries:** Auditing a governed account takes 14+ view calls (`isClone`, `getCode`, roles, whitelists, definitions). During our live Sepolia run, a block advance mid-read triggered our block-reorg/drift guard (`unavailable`) until retried.
   - **Suggestion:** Add a batched `multicall` / single-block `readAccountPolicy` helper (or an on-chain summary view) so verifiers can fetch a coherent snapshot in one RPC round-trip.
5. **Upfront per-network gas expectations:** Full Sepolia deployment + guard + RBAC configuration consumed `~96.3M` total gas (`76.7M + 5.3M + 14.3M`). While cheap in test ETH on Sepolia, listing expected gas per network upfront helps builders budget and avoid block-gas-limit surprises on stricter testnets/L2s.

## Scope & limitations

- Key rotation, automated fee-replacement (RBF), and deep reorg recovery remain outside this hackathon pilot.
- Operational role keys are distinct addresses, held on a single DPAPI-protected workstation for this pilot rather than institutional HSM custody.

Integration code: [`packages/identity/src/governed.ts`](packages/identity/src/governed.ts), [`packages/identity/src/receipts.ts`](packages/identity/src/receipts.ts), [`contracts/src/ResearchReceipt.sol`](contracts/src/ResearchReceipt.sol), [`contracts/test/BloxchainPolicy.t.sol`](contracts/test/BloxchainPolicy.t.sol), and [chain integration notes](docs/chain-integration.md).
