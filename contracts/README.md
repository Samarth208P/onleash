# @onleash/contracts

Owner: sam. `ResearchReceipt.sol` authorizes one governed contract account per request until a deadline, accepts a public hash, makes identical submissions idempotent, rejects conflicting receipts and supports organizer revocation. It cannot attest that every contract is a Bloxchain account; the integration must confirm factory lineage and current policy before the organizer authorizes it. The organizer is immutable; no upgrade/admin transfer is included.

For role assignments, receipt authorization and mined evidence, read the [identity and governed-account plan](../docs/identity-and-accounts/README.md).

Install [Foundry](https://getfoundry.sh/introduction/installation/) **v1.10.1**, then from root run `pnpm install --frozen-lockfile` and `pnpm --filter @onleash/contracts test`. `pnpm --filter @onleash/contracts build` builds separately from the JavaScript workspace. Solidity 0.8.35, Cancun, optimizer and via-IR are pinned; via-IR is needed by the installed Bloxchain definitions. Direct OpenZeppelin remappings use the same 5.6.1 dependencies as Bloxchain. No Git submodules are needed.

The receipt suite checks expiry, revocation, authorization, immutable hashes and 256 fuzz cases. `BloxchainPolicy.t.sol` uses the actual installed `BasicFactory`/`BasicAccount`, deterministic cloning, owner-signed EIP-712 configuration and a distinct broadcaster. It proves restricted receipt success, forbidden target rejection and rejection of executor administration. Configuration never impersonates the account itself or modifies storage through cheatcodes. Foundry impersonation/signing is used for local test actors only.

These tests are local EVM evidence, not mined Sepolia transactions or partner acceptance. `ResearchReceiptTest`'s small account fixture tests receipt authorization only; the separate Bloxchain suite tests real permission enforcement. Upstream Solidity warnings about future `at` keyword and unreachable code are not onleash test failures. See [chain integration](../docs/chain-integration.md) before deployments. No keys/RPC configuration is consumed by the contract tests, and no live transaction is sent.

For the local identity/account scenario run `pnpm demo:fork` from root with Forge 1.10.1 on PATH. This is an opt-in fork test. It needs read-only public Sepolia RPC access, uses its own temporary parent and test actors, and discards its state on exit. The ordinary contract tests remain offline.
