# @onleash/shared

Owner: both. Strict runtime schemas and wire types for onboarding requests, checks, role-labeled identities and signed result envelopes. Both work plans point to [the version 1 API contract](../../docs/api-contract.md). These interfaces are proposed in PR #4 for djay's integration review; no human approval or merge is implied.

From root: `pnpm --filter @onleash/shared typecheck` and `pnpm --filter @onleash/shared build`. No standalone server or environment variables. Compiled ESM exports/types are the default; rebuild after editing. The `development` export condition exposes TypeScript source. Schemas are browser-safe and use the existing pinned Zod 3 dependency.

Preserve snake_case wire fields. `operator_consent` is mandatory, unknown fields and duplicate checks are rejected, repository access is restricted to `contents:read`, and proof of personhood is unsupported in this pilot. `ens_binding`, `ens_resolution`, EOA control and `account_policy` are independent. Identity/address fields alone are declarations; trust requires the corresponding current check evidence. A partial failure is visible through check outcomes and `failed_steps`, never converted into a successful result.
