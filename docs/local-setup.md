# Local setup

For the local owner dashboard and worker, start with the [Docker preview](owner-preview.md). This guide covers standalone package development and the earlier qualification flow. Use the [full migration list](change-review.md) for standalone APIs.

Use Node **22.16.0 or newer within Node 22** and **pnpm 11.9.0**. The frozen lockfile is authoritative. For a separately managed Supabase database, see [hosted setup](supabase-setup.md) for CLI linking, the private schema and restricted SQL credentials. Use disposable local PostgreSQL 17 for tests and CI. Web shells run independently.

Solidity tests require free Foundry **v1.10.1**, available from [official releases](https://github.com/foundry-rs/foundry/releases/tag/v1.10.1). Verify `forge --version` and PATH. First compilation downloads solc 0.8.35. No paid services are used. `onleash.eth` and its resolver/subregistry are deployed on Sepolia using a dedicated faucet-funded wallet; automatic chain provisioning remains unconfigured. See [required configuration](required-configuration.md).

## Build and configure

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @leash/api keygen <private-file-outside-repository>
```

The last command prints a setup secret once. Protect both, retain them across restarts and never commit them. Copy the [root `.env.example`](../.env.example) to root `.env` only if it does not already exist, then fill the private SQL DSN/schema, key path and secret. All local settings belong in this one ignored file; remove old service `.env` / `.env.local` files after preserving their settings. The scoped package commands reject legacy service files so Next.js cannot silently load them again. Independent local APIs require an isolated schema/project; do not mix separate signing/setup identities in the shared schema. After the administrator has provisioned, migrated and restricted the isolated schema, from root:

```sh
pnpm --filter @leash/api organization:create "Demo organizer"
pnpm --filter @leash/api start
```

Save the organization API key printed once. Use it as a Bearer token for `/v1` routes. Migrations are explicit, checksummed and repeatable. Set `LEASH_MIGRATION_DATABASE_URL` and `LEASH_MIGRATION_DATABASE_SCHEMA` deliberately, then run `pnpm --filter @leash/api db:migrate`; that command never falls back to the service database variables. For watch mode use `pnpm dev:api`; `pnpm dev` also starts both web shells. `/health` checks process liveness; `/ready` checks database readiness and reports missing adapters. For governed onboarding, configure the GitHub callback, managed runtime and signer roles in the [operating guide](identity-governance-operations.md). See [API README](../apps/api/README.md), [API contract](api-contract.md) and [chain integration](chain-integration.md).

The wrapper resolves `.env` from the repository root regardless of package working directory. Explicit shell/hosting values override the same root name, including an empty value that disables it. Root `*_FILE` paths resolve relative to the repository; shell-provided paths keep the caller's working-directory semantics. Values are literal, with no `${VARIABLE}` interpolation. Hosted deployments work without a root file. OS/tooling variables remain inherited; application variables are filtered by service. This prevents accidental environment propagation, not filesystem access: same-user processes can read the root file. The separate receipt-runtime command does not create a sandbox or replace custody review.

Review the selected database and origins before starting a local API: this file can intentionally contain hosted credentials. `LEASH_LOCAL_API_URL` is only a saved reference and is not consumed. To run an independent local API, explicitly set an isolated `DATABASE_URL`/`DATABASE_SCHEMA`, its own signing/setup identity, and `PUBLIC_API_URL=http://127.0.0.1:3002`; point `LEASH_API_URL` at that origin for the web and portal. Local defaults never override existing hosted settings.

| Command | Purpose |
| --- | --- |
| `pnpm dev:web` | Next.js shell on 127.0.0.1:3000 |
| `pnpm dev:portal` | Portal shell on 127.0.0.1:3001 |
| `pnpm dev:api` | API on 127.0.0.1:3002; requires environment |
| `pnpm dev:runtime` | Research-only runtime on 127.0.0.1:3003; uses `LEASH_RUNTIME_HOST`/`LEASH_RUNTIME_PORT` |
| `pnpm chain:check` | Read-only onleash.eth deployment check on Sepolia; no key required |
| `pnpm chain:preflight` | Read-only check of configured operational roles and deployment prerequisites |
| `pnpm github:check` | Setup-only live App/installation/repository-token check; private key stays outside Git |
| `pnpm supabase:link` | Link pinned Supabase CLI to the configured hosted project; no schema reset |
| `pnpm check` | Build packages, strict TypeScript including tests, ESLint and Prettier |
| `pnpm build` | JavaScript packages/apps; Foundry remains separate |
| `pnpm test` | Scoped environment tests, unit tests and configured PostgreSQL integration tests |
| `pnpm test:smoke` | Compiled API over HTTP in a temporary database; build first |
| `pnpm --filter @leash/contracts test` | Foundry receipt and Bloxchain tests |
| `pnpm db:down` | Stop database without deleting its volume |

For integration/smoke tests, start the optional local test database with `pnpm db:up` and set `TEST_DATABASE_URL`. PowerShell: `$env:TEST_DATABASE_URL='postgres://leash:leash_local_only@127.0.0.1:5432/leash'`. POSIX shells: `export TEST_DATABASE_URL=...`. Tests use explicit injected configuration rather than loading the private root file. Integration tests create/drop unique `test_*` schemas. Smoke creates/drops its own `smoke_*` database and needs `CREATEDB`. Never point these suites at hosted Supabase or production. Database tests explicitly skip without the variable; smoke refuses to run. CI always supplies an isolated database. The [web README](../apps/web/README.md) lists browser regression commands and their evidence limits.

## Dependencies and CI

Shared/identity packages export compiled ESM/declarations; `build:packages` runs before development/checking. Server imports use `.js` paths. Explicit Postgres SQL migrations are the schema source; installed Drizzle is not a competing migration system.

Dependencies remain pinned with strict peers. Preserve starter wallet-stack peer overrides and disabled optional WebSocket native accelerators when upgrading. Prettier ignores Markdown to preserve the partner checklist. Next.js automatic agent-rule generation remains disabled.

**Backend CI** runs only in public `Samarth208P/Leash` on standard Ubuntu runners. GitHub operations use Samarth208P only. Actions are commit-pinned, tokens read-only, checkout credentials not persisted, and no deploy secrets or cache/artifact uploads are used. CI installs the frozen lockfile, checks/tests/builds JS, then runs compiled smoke and Foundry. Standard runners are free for public repositories ([GitHub billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)); no paid runner/private-repository fallback exists.

Before large-organization deployment, complete real adapters/chain acceptance, identity-provider integration, key rotation/recovery, backups/retention, monitoring and capacity/security validation. Tests establish the tested behavior, not an enterprise SLA or sponsor qualification.
