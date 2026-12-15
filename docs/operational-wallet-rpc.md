# Reviewed operational wallet RPC

**Please take note — critical change:** an optional local bridge can sign exact reviewed Sepolia operations with dedicated operational keys. **Impact:** the local Windows profile controls those pilot keys; this is not independent organizational custody. **Action required:** review the actual request, participant approvals and every public capability before explicitly enabling signing. The bridge does not replace the existing approval or transaction journal checks.

The parent administrator is excluded. Parent grants, receipt deployment and value transfers belong to the separate reviewed bootstrap runner. This bridge accepts only zero-value transactions from the operational addresses selected for one request. Recovery should remain absent unless an independently reviewed operation needs it. There is no public listener, unrestricted wallet API, browser CORS, personal signing, chain switching, deployment transaction, delegation or broadcast method.

## Public capability manifest

Create a public JSON manifest for the actual request after checking the participant preview. Keep it under an ignored `.leash` review directory. Its fields are:

| Field | Required meaning |
| --- | --- |
| `version`, `chain_id` | `1`, `11155111` |
| `request_id` | Actual canonical request UUID, never a reusable agent or connection ID |
| `governed_account` | Independently predicted request account |
| `policy_digest`, `publication_digest` | Digests shown in the current approved previews |
| `expires_at` | ISO timestamp, at most 30 minutes after launch |
| `rpc_url` | Trusted public Sepolia read RPC; no credential, query or fragment |
| `roles` | Selected role-to-address map: `operator`, `issuer`, `recordWriter`, `executor`, `broadcaster`, `receiptOrganizer`; the parser also supports explicitly reviewed `recovery` |
| `targets` | Exact required factory, registry, resolver, account and receipt destinations |
| `max_gas` | Positive decimal bound, at most 100,000,000 |
| `max_fee_per_gas_wei` | Positive decimal bound, at most 2 gwei |
| `total_transaction_budget_wei` | Manifest-wide maximum sum of reserved transaction gas limits times fee caps, at most 0.2 faucet ETH |
| `approvals` | Initially `[]`; exact short-lived digest entries are added only after review |

The role set, request, account, destinations, public approval digests, RPC, budgets and manifest expiry are fixed for one running session. Only the exact `approvals` list may change. A new base manifest requires stopping the bridge and repeating review, including inspection of earlier budgets and operations. A public reservation ledger under the user's home directory at `.leash/wallet-journals/<manifest-hash>.json` records each transaction's exact digest, sender, nonce and maximum fee cost **before key use**; it contains no private keys or signatures. The hash excludes the mutable approvals, so copying the same manifest elsewhere cannot reset its budget or nonce bindings. Address locks in that directory prevent concurrent sessions from using the same signer, including across different manifests; a crashed process leaves locks for explicit reconciliation. Never delete a ledger or lock merely to retry. Preserve the API's separate signed-transaction database journal as well; the bridge is not a replacement for durable transaction recovery.

## Capture without keys

Build packages first with `pnpm build:packages`. On Windows, from the repository root:

```powershell
pwsh -File scripts/start-wallet-rpc.ps1 -Manifest <reviewed-public-manifest.json> -CaptureDirectory <public-review-directory>
```

The default mode never opens or decrypts the operational bundle. It verifies the manifest and upstream chain, binds only `127.0.0.1:8545`, permits bounded preparation reads, writes an unsigned public proposal, and refuses signing. Failed signing leaves no new signature to persist in the CLI journal. Do not delete existing journal rows when retrying.

Only explicit wait mode enables keys:

```powershell
pwsh -File scripts/start-wallet-rpc.ps1 -Manifest <reviewed-public-manifest.json> -CaptureDirectory <public-review-directory> -Mode wait -EnableSigning
```

The wrapper reads `LEASH_OPERATIONAL_WALLETS_FILE` from the single root `.env`, refuses a bundle inside the repository, decrypts its `privateBundleDpapi` field using Windows DPAPI CurrentUser, and pipes only the selected roles to Node through stdin. Keys do not enter arguments, environment, plaintext files or logs. The child derives each address and matches the manifest. Temporary plaintext byte arrays are cleared, but managed strings cannot be reliably zeroized; stop the process after use and protect the Windows account and machine. This is a trusted local process, not isolation from other processes running under the same user.

Set `LEASH_WALLET_RPC=http://127.0.0.1:8545`, `LEASH_RECEIPT_SIGNER=wallet` and matching fee/public chain settings in root `.env`. Use the existing `pnpm --filter @onleash/api chain ...` commands. The journal still verifies current participant consent, exact policy/publication intent, current research digest, nonce, recovered signature and fee quote, then persists signed bytes before broadcasting through the public RPC. The loopback wallet transport allows 100 seconds; ordinary public RPC limits are unchanged.

## Approve one pending request

Wait mode writes the exact unsigned proposal and holds that RPC request for at most 90 seconds. Inspect the role, request, destination, zero value, calldata or typed-data contents, nonce, deadline and fee against the current participant preview and reviewed deployment. Transaction digests bind every normalized transaction field; typed-data digests use the exact pinned Bloxchain EIP-712 schema. Typed data must name the request's governed account, correct role and Sepolia, have zero payment/value and expire within five minutes.

After review, approve only the displayed file:

```sh
node scripts/approve-wallet-capability.mjs <reviewed-public-manifest.json> <captured-public-proposal.json> --approve
```

The helper recomputes the displayed payload's digest, refuses altered/stale proposals and atomically adds an exact capability valid for at most 120 seconds. It does not load keys, sign or broadcast. A changed digest is a new review. The bridge rereads the manifest, rechecks expiry and exact authority immediately before key use, verifies the current pending transaction nonce, and denies when the RPC caller disconnects. Removing a capability prevents new signing, but cannot recall a signature already returned or a broadcast transaction.

If review exceeds 90 seconds, the request fails. Bloxchain retries can produce a new deadline and digest; inspect the next capture. Each attempt gets a new capture file and observation time, including identical retries; a session accepts at most 128 captures. There is no wildcard or automatic fallback. Identical approved transaction retries reuse the same bytes within the session, and a different payload for a reserved nonce is rejected across restarts. A reservation can remain after a crash before signing; reconcile rather than releasing it automatically. Capture files contain public calldata and typed data, never key material or signed transaction bytes.

## Validation and limits

Run `node --test scripts/wallet-rpc.test.mjs`. Tests use disposable keys and a fake read RPC with a real loopback HTTP server: transaction preparation, transaction/EIP-712 recovery, exact digest approval, hostile Origin/Host, oversized bodies, wrong keys, request substitution, delegation, expiry, cancellation, nonce conflict and budget limits. A PowerShell parser check validates wrapper syntax without decrypting any production bundle. None of these tests demonstrates public-chain execution or qualified admission.

Validation on 2026-12-05: all 13 test cases passed, targeted ESLint/Prettier checks passed, and the PowerShell wrapper parsed successfully. `pwsh -NoProfile -File scripts/wallet-process-smoke.ps1` passed a harmless Node 22 version launch using the same cleared environment and verified cleanup after a synthetic failed start; it reads no wallet configuration. Peer review checked the durable reservation ledger, canonical manifest identity, signer locks, fresh captures and gas limits. The wrapper's DPAPI-to-stdin flow has not been exercised end to end. The bridge was not started with operational keys; neither the bridge nor these validation commands read a real operational bundle.
