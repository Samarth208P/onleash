# @onleash/operator

Owner: djay. Request-bound operator consent, plus a roster check that is not wired in yet.

From root: `pnpm --filter @onleash/operator build`, `pnpm --filter @onleash/operator typecheck`, `pnpm exec vitest run packages/operator`. The package exports compiled `dist` (with a `development` condition pointing at `src`), so build it before running the compiled API.

- `verifyConsentSignature({ statement, signature })` recovers the EIP-191 (`personal_sign`) signer, or returns `null` for unreadable signatures. Smart-contract wallets (ERC-1271) are not supported yet.
- `recordConsent(...)` verifies that the declared `operator` signed the exact statement (a signature over anything else recovers some other address and fails with `signer_mismatch`), stores a `ConsentRecord` through the caller's `ConsentStore` until the request deadline and returns the `operator_consent` outcome (method `eip191_operator_signature`, evidence: operator address and statement SHA-256).
- `recheckConsent(record, statement)` is used on refresh. The caller passes the statement rebuilt from the current request; it must hash to the stored digest, and the stored signature must still recover the stored operator. Missing, revoked and past-deadline records fail.
- `checkRoster(roster, operator)` returns a `team_membership` outcome. It is pure and not used by the API, because no roster upload contract exists yet; the API reports `team_membership` as unavailable.

No environment variables or credentials. Storage lives in `apps/api` (migration `0002`).
