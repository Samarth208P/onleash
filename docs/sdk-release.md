# SDK distribution rehearsal

The [Node client](../packages/sdk/README.md) is private at version 0.0.0. The package exports ESM and TypeScript declarations. The repository's supported Node 22 version and locked workspace dependencies are required to run the rehearsal.

From a clean checkout, run `pnpm install --frozen-lockfile`, `pnpm check` and `npm --prefix packages/sdk run test:pack`. The [pack check](../packages/sdk/test/packed.mjs) builds the SDK and checks the exact archive file list. It installs the tarball into a fresh temporary project with install scripts disabled. npm may fetch the pinned Zod dependency. The [consumer](../packages/sdk/test/consumer.mjs) imports the installed package, validates a mocked proposal, rejects an invalid repository before transport and checks the number of calls. A separate TypeScript consumer resolves the installed declarations. The temporary files are removed after the check.

## Release procedure

1. Compare the proposed client with the [API contract](api-contract.md#workspace-and-action-boundaries). List supported server versions, changed inputs, outcome states and migration steps. Run the PostgreSQL suite and check upstream CI.
2. Keep 0.0.0 for internal rehearsals. Use 0.1.0 for the first approved preview. During preview, increment the minor version for incompatible changes and document each migration. After 1.0, use a major increment for breaking changes, a minor increment for backward-compatible additions and a patch increment for compatible fixes.
3. Repeat the rehearsal at the selected version. Record the source commit, package version, archive integrity and test results. Verify the final artifact matches that integrity before distribution. Never reuse a version for different bytes.
4. Keep the private flag in place until a separate publication decision identifies the registry, scope owner, access policy and approver. A release operator should verify the installed registry artifact from a new consumer before recommending adoption.
5. If verification fails, stop distribution, flag the affected version and pin consumers to the last verified release. Ship corrections under a new version. Never silently replace a distributed archive.

The local rehearsal makes no provider writes or registry publication. The separate independent integration exercise remains open.
