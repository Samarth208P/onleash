# Public Sepolia bootstrap for review

**Please take note — critical change:** new publication approvals bind a separate resolver for each request. **Impact:** existing publication previews need renewed approval; the parent must deploy the matching resolver before publication. **Action required:** djay and sam review custody, source, exact calldata, funding and role scope before any public signing, as required by the [operations runbook](../../docs/identity-governance-operations.md). This document records preparation, not approval or public execution.

The [public proposal](bootstrap-proposal.json) contains the full unsigned calldata, chain ID, sender, destination, nonce, value, estimated gas and fee ceiling for every proposed transaction. Its UUID `00000000-0000-4000-8000-000000000001` is a preparation placeholder. No corresponding request was created or verified. Do not sign this sample. Regenerate for the actual qualification request.

## Observed public state

The proposal was generated on 2026-12-05 from Sepolia block **12276568**. Its recorded block hash pins the observation. The parent administrator's confirmed and pending nonces both read **6**. Its balance was `2.999999999916551004` test ETH. All seven proposed operational addresses had zero balances. The issuer held no root registry roles, and the writer held no root roles on the shared parent resolver. These observations are historical and must be refreshed immediately before signing.

| Prepared item | Address or value | Current meaning |
| --- | --- | --- |
| Receipt deployment | `0xFc72673D3D78BD929FccBAF3d6A32BC07D98303A` | Predicted from parent nonce 6; no code at the observed block. Any earlier parent transaction changes this address. |
| Receipt organizer | `0x6cdb011Ff919Fd8D743e7d7170ba99F0D1266dB6` | Proposed immutable constructor argument, not yet an active deployment. |
| Placeholder request resolver | `0x6eb305DB1b3B4d852F67175Bfb3Bcb90e126482F` | Predicted from parent, factory and placeholder UUID; no code at the observed block. |
| Issuer root grant | `ROLE_REGISTRAR = 1` | Can issue available children under `onleash.eth`. It cannot edit existing children, renew, unregister or administer roles. |
| Isolated resolver writer | `SET_TEXT = 16` | Only this resolver instance; no grant on the shared parent resolver. |
| Isolated resolver administrator | `SET_TEXT_ADMIN = 16 << 128` | Parent can administer text-writer roles on this instance; no upgrade or link authority. |

ENSv2's resolver has no per-name permission boundary. Key-specific setter grants also apply across names using that instance. Separate instances provide the intended request boundary; do not point other requests at this resolver. The registrar grant is the minimum existing registry role for issuance, but it is not request-bound: an issuer can create any currently available child under this parent. A dedicated registrar contract would be needed to enforce a narrower label constraint on chain. These limits require explicit review. Sources: [resolver permissions](https://docs.ens.domains/ensv2/permissioned-resolver/) and [registry permissions](https://docs.ens.domains/ensv2/permissioned-registry/).

The deterministic resolver formula uses the verified factory's `proxyLogic`, the parent administrator as deployer and `keccak256("leash-agent-resolver-v1:" + requestUUID)` as salt. The proposal simulated `deployProxy` and matched its returned address. Its deployed implementation must subsequently match the pinned PermissionedResolver implementation. Source: [verifiable factory](https://docs.ens.domains/ensv2/verifiable-factory/).

The pilot configures the same writer key across requests. It can edit every resolver that grants it `SET_TEXT`; separate resolver addresses do not create independent tenant custody. The cross-resolver fork test uses different writers and proves rejection only for unassigned writers. Production tenant isolation needs distinct scoped writers and custody review. The genesis initializer grants exactly the two root roles shown above, with no initializer calls, setter-specific grants, upgrade role, link role or broader administrator role. Subsequent readback checks factory provenance and exact root role counts; it does not enumerate all possible later key-specific grants by the trusted text administrator.

## Receipt source and spending ceiling

The planner checks the normalized source hash against the local Foundry artifact, then performs a read-only constructor call and compares its returned runtime bytecode with the compiled runtime containing the chosen organizer. The current compiler is Solidity `0.8.35+commit.47b9dedd`. The full creation and expected runtime hashes are in the JSON. This checks artifact consistency; it does not replace human review of [ResearchReceipt.sol](../../contracts/src/ResearchReceipt.sol) or prove a deployed contract exists.

The eight proposed parent transactions are receipt deployment, isolated resolver deployment, issuer registration grant, then funding the operator, issuer, writer, broadcaster and receipt organizer. Proposed gas limits are estimates plus 30%. The maximum price is **2 gwei per gas** and may only be reduced with `LEASH_BOOTSTRAP_MAX_FEE_WEI`. At this snapshot, the maximum parent outflow was **0.184363968 test ETH**, including these conservative reserves:

| Role | Reserve in test ETH | Basis at the 2 gwei ceiling |
| --- | --- | --- |
| Operator | 0.020 | 10 million gas |
| Issuer | 0.004 | 2 million gas |
| Record writer | 0.006 | 3 million gas |
| Broadcaster | 0.140 | 70 million gas, including two existing 30 million policy transaction limits and receipt capacity |
| Receipt organizer | 0.004 | 2 million gas |

Funding reserves are not measured qualification costs or a promise that subsequent transactions will succeed. The executor only signs this flow; recovery is standby, so neither receives funds in this proposal. Unused funds remain with their assigned roles. The planner estimates each transaction independently at the same block without state overrides. It does not simulate an entire mined bundle or authorize spending. A price cap below current base fee, pending parent nonce, unexpected grants, existing predicted code, failed estimation or insufficient parent balance blocks the report.

## Regenerate and complete the approved flow

The planner never opens wallet files, signs or broadcasts. It reads the public [role manifest](../../docs/deployments/onleash-operations-proposed.json), local receipt build artifacts and public RPC. It refuses to overwrite an existing output file. Use a new output filename on each run:

```powershell
pnpm --filter @onleash/contracts build
pnpm --filter @onleash/identity... build
$requestUuid = '<actual-canonical-qualification-request-uuid>'
node scripts/with-env.mjs identity-bootstrap node packages/identity/scripts/prepare-bootstrap.mjs $requestUuid packages/identity/bootstrap-actual-review.json
```

The full request flow and signer selection remain in the [operations runbook](../../docs/identity-governance-operations.md). The required order is:

1. Complete the GitHub callback/configuration setup and the djay custody/grant review. The seven dedicated keys share one Windows DPAPI account today; they are distinct role keys, not independently controlled enterprise authorities. A reviewed wallet interface must expose the intended keys without putting them in hosted services.
2. Create the actual request, complete scoped consent, GitHub access and wallet control, and wait for its agent provisioning. Setup access expires after one hour. Regenerate this proposal with that request UUID and the current parent nonce before any signing. Its nonce-dependent receipt address and request-dependent resolver address must match the reviewed configuration.
3. After reviewing the exact unsigned transactions, use the reviewed parent wallet to deploy and fund the proposed contracts/roles. Reconcile every mined transaction before continuing. Verify receipt runtime bytecode and immutable organizer, resolver provenance/root roles, issuer registration grant and current balances. Update the API and receiving portal to the same real receipt deployment and public role configuration.
4. Review and sign fresh publication and policy previews for the exact request and deployments. Approvals expire after five minutes. The local signer uses explicit `LEASH_RECEIPT_SIGNER=wallet` for the shared hosted research runtime; that runtime cannot hold or sign with the executor key. Run the approved `chain complete <request-uuid> --broadcast` sequence through the reviewed local wallet bridge. This is a manual signing step, not something the API starts after a connection.
5. Refresh the requested checks and research observation, verify fresh signed delivery and successful admission in the receiving portal, and separately capture the approved mined allowed/rejected public transaction evidence. A completed chain sequence is not itself qualified admission.

The current blockers are concrete: no deployed receipt, no actual request resolver, no issuer registration grant, unfunded operational roles, no recorded custody/calldata approval, and no demonstrated public allowed/rejected transaction or successful qualified admission. The placeholder cannot satisfy any of those gates. Configuration and GitHub/runtime prerequisites must also pass in the intended hosted environment. Per-request resolver deployment currently requires the parent review step; automatic production provisioning is not claimed.

After the root `.env` was populated with the proposed public roles, the scoped deployment preflight was run at block **12276580**. It correctly remained `blocked`: `config.receipt`, `network.receipt`, and funding for `issuer`, `recordWriter`, `broadcaster` and `receiptOrganizer` failed. Public role separation, parent isolation, fee-cap configuration, ENS parent, ERC-8004 registry and Bloxchain factory checks passed. The preflight does not inspect a wallet bridge, issuer grants or any actual request's resolver, so those remain separate gates. No hosted configuration was changed by this check.

## Validation completed

Identity unit tests passed **66/66**. The loopback Sepolia fork deployed two request resolvers, rejected cross-resolver and shared-parent writes, and completed real TypeScript publication, readback, journal retry, receipt execution and revocation checks. No public transaction was sent. The read-only live planner estimated all eight proposed transactions and matched receipt constructor/runtime and resolver prediction. Its empty simulation `blockers` list means only that preparation checks passed at the recorded block; `human_review_status` remains `not_recorded` and `qualified_admission_proven` remains `false`.

## Apply a reviewed actual-request plan

`scripts/apply-bootstrap.mjs` is a separate, explicit parent-wallet executor for these eight reviewed operations. The ordinary identity transaction executor remains limited to zero-value calls; it is not widened to permit bootstrap funding or deployments. The bootstrap tool reconstructs allowed calldata from the reviewed role manifest, pinned receipt build/source and deterministic request resolver, and caps every step at the original proposal's gas limit. Total value plus maximum gas fees cannot exceed **184363968000000000 wei**. It refuses the placeholder UUID. A changed receipt artifact, role, destination, calldata, nonce, gas limit or fee ceiling requires a new proposal and appropriate review; a forged proposal hash cannot bypass those checks.

From the repository root, first run the read-only mode with the exact hash of the actual public plan. The hash is `bootstrapPlanHash(plan)` from `scripts/bootstrap-apply-core.mjs`, over the parsed JSON object. The private journal directory must be outside the repository:

```text
node scripts/with-env.mjs identity-bootstrap node packages/identity/scripts/apply-bootstrap.mjs <actual-plan.json> <actual-request-uuid> <approved-plan-hash> <private-journal-directory> --check
```

`--check` validates public inputs only and does not read stdin, sign, broadcast or create a journal. To execute an already reviewed plan, the coordinating operator explicitly selects `--broadcast` and supplies exactly one `0x`-prefixed 32-byte parent private-key line through redirected stdin from the local DPAPI wrapper. Never put that value in a command argument, environment variable, transcript, log or temporary plaintext file. The existing parent envelope uses Windows `ConvertFrom-SecureString` protection; it is distinct from the operational bundle's encrypted JSON format. Inspect only envelope property names and public address metadata when checking formats. The wrapper must catch errors without printing decrypted values. The executor derives and checks the expected public parent address before any signature.

The executor verifies Sepolia, the observed block, current confirmed/pending nonce and initial parent/grant state. Immediately before every new signature it rechecks parent provenance and the pinned factory proxy logic, current gas estimation, fee headroom and remaining funded budget. It validates signed bytes against the exact intent and durably writes them before broadcasting. Each successful transaction requires two confirmations and contract/role readback before the next step. A mined revert, unexpected nonce, failed readback or changed provenance stops execution.

The journal stores the public plan and signed transactions, never the private key. Restrict its directory ACL to the signing user. An exclusive lock under the current user's `.leash/bootstrap-locks` prevents concurrent parent operations across journal directories; it records the process ID and plan hash. Retry with the same plan/hash/journal after an interrupted connection. Already mined operations are reconciled, and an unconfirmed operation can only replay its original signed bytes. A process crash may leave a lock or incomplete journal file: inspect process state and on-chain hashes before manual recovery. Never delete a journal or change the plan to bypass a failed operation. No automatic fee replacement or nonce skipping is supported.

Run `node --test packages/identity/test/bootstrap-apply.test.mjs` after building contracts and identity. These tests use disposable local keys and mock RPC: they cover plan tampering, sender/chain/nonce rejection, lost-response reconciliation, mined reverts, journal tampering, concurrent lock exclusion and changed live authority. Public execution remains a separate explicit action; tests do not count as public transaction evidence.
