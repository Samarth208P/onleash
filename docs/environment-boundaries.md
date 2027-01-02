# Environment boundaries

Use the [local owner preview](owner-preview.md) for development and rehearsals. The [inventory](environments.example.json) has exactly two entries, local preview and production. Keep their credentials, databases and origins separate. Earlier diagnostic results below are historical and confer no deployment approval.

| Environment | Public traffic | Database and credentials |
| --- | --- | --- |
| Preview | Local web and API on localhost ports 3000 and 3002 | Dedicated Compose PostgreSQL volume and local key volumes. API and worker currently share a restricted login. |
| Production | Separate HTTPS origins and production-only provider registrations | Independent database, access policies, credential namespace and backups. Confirm resource IDs and grants before cutover. |

## Verified boundaries on 28 December 2026

The release target for BASE-009 is the isolated candidate. The historical Supabase deployment remains outside this boundary and must not receive candidate secrets, traffic or migrations. No cutover occurred.

| Check | Observed result |
| --- | --- |
| Origins | The private inventory passed the declaration check. All four web and API hostnames matched verified domains in their respective Vercel projects with no branch override. Local web and API use separate loopback ports. Domain assignment alone does not establish availability. |
| Databases | Local preview uses its own Compose volume. The staging and candidate integrations each belong to their own migration project. The direct candidate endpoint fingerprint matched the independent migration record and differed from staging. |
| Running identities | [Staging](retired-environment.md#runtime-result) passed at b35f3c2. At 4bf48a9 the candidate's first two requests redirected to authentication. Both deployments were removed. After confirming platform authentication on fresh protected Previews, each POST returned 200 with the expected revision, role and 42 migration checksums verified. The API and worker each used their own existing restricted login. |
| Cleanup | All four candidate diagnostic URLs returned 404 after removal. Both projects retained their two previous builds, no Preview variables and no automation secrets. Vercel Authentication remained enabled. No persistent worker started. |
| Backups | **Hold** · The [two hosted histories](retention.md#recovery-copy-inventory) belong to different Neon projects and branches. The six-hour restore window excludes internal recovery versions retained for 30 days. The owner accepted this internal retention on 30 December 2026. Onleash-managed backups retain their seven-day limit. [Scheduled local backups](local-operations.md#monitor-recurring-backups) and [offline credential recovery](credential-inventory.md#offline-recovery-rehearsal) passed. Hosted scheduling, independent custody and physical deletion remain unverified. |
| Provider boundary | The ten Vercel projects contained no GitHub or OAuth settings. Both hosted integrations are disabled with separate reserved references. No preview provider secret was assigned to either hosted environment. This check covers the configured inventory only. Provider-side registrations, approved callback lists and successful login still require AUTH-001, AUTH-002 and OPS-005 before enablement. |

The [binding checks](../apps/api/src/service-binding.ts) run read-only queries as each service and verify session identity, schema, grants and ledger checksums. The migration owner applied the schema and grants separately. The [privilege suite](../apps/api/test/privileges.test.ts) exercises the grant script and denied writes against PostgreSQL. SEC-004 covers those database credentials. SEC-003 still requires the deployed application stack. The [secret inventory](credential-inventory.md) lists the service inputs and their custodians.

## Production candidate

### Candidate upgrade through 0046

On 30 December 2026 the migration owner verified the Free Neon resource, its sole link to the candidate migrations project and the pinned direct endpoint. There were no API or worker sessions. All 42 checksums matched. All 53 tables were checked for application data, excluding the ledger and the empty cursor position. The first rehearsal rolled back when the local grant checker expected one service parameter instead of two. After correcting that checker, a second rehearsal verified both roles and rolled back to 0042. The approved transaction applied 0043–0046 and [restricted grants](../scripts/service-grants.sql) in 1,771 ms from first migration through validation. A fresh read-only connection verified 46 checksums, 56 tables with no application data and both roles' catalog permissions. Service authentication and ingress still need a deployed check.

The existing Onleash OAuth registration points to the historical web origin at `/auth/github/callback`. OnLeash Agents uses the same origin at `/github/callback`. Neither lists a candidate callback. Registration settings were inspected read-only. No credentials, deployments or traffic changed.

### Candidate checks on 31 December 2026

The API and worker projects received the independently verified endpoint fingerprint in Production. Separate protected, unpromoted builds ran the bundled service binding check with each project's existing login and actions disabled. Both verified all 46 checksums, identity and effective privileges. Neither build had an alias. Anonymous requests returned 302. The output contained only a static 404 page. No worker process started. After checking both deployment IDs, team, project, diagnostic logs and zero aliases again, the operator removed the two builds and verified both IDs were absent. Repeat the checks on running service pools for SEC-003.

The new Onleash Candidate Login OAuth app saved the verified candidate web origin with the exact `/auth/github/callback` path. The separate private Onleash Candidate Agents app uses the same web origin with setup at `/platform/github/callback` and authorization at `/platform/github/verify`. It is restricted to the owner account. Webhooks remain inactive and no installations or extra permissions were requested. The candidate API has the verified web origins, app ID and slug. Web has the matching installation origin. A fresh shared ingress secret was supplied to both projects through standard input. Both entries were confirmed sensitive and Production-only. This does not test a live request. The [1 January rollout](vercel-deployment.md#github-login-rollout-on-1-january-2027) supplied all four client settings. End-to-end sign-in and installation remain pending.

### Earlier candidate checks

On 27 December 2026, a read-only Vercel review confirmed separate staging and candidate Neon stores linked to their respective migration projects. Both API dashboards showed **No Production Deployment**. Neither API can be treated as a verified running deployment from that evidence. The local owner and rehearsal stacks each had five healthy containers and 42 migration records through version 42. They remain local environments. See the [backup review](retention.md#recovery-copy-inventory).

On 25 December 2026 the owner approved a separate free candidate with fresh identities and no traffic switch. The historical deployment remains live. Never use candidate credentials to recover historical signatures or decrypt historical data.

At c95389b the candidate had separate Vercel projects for migrations, API, worker, runtime and web. Only the migration project received the new Neon integration. The empty database in Singapore had a distinct direct endpoint from staging. The first transaction created the schema, applied 42 migrations and restricted grants, then rolled back. The schema and both logins were absent afterward. Application, replay and readiness passed with TLS 1.3. Local DNS required a process-only fallback with certificate verification enabled.

Four unpromoted verification builds passed. The API and worker each authenticated using the expected restricted role and checked ledger 0042 and the [service permissions](../apps/api/src/service-binding.ts). The API required an external worker. Actions were disabled. The builds compared configured origins and fresh credentials against private expectations, checked that the runtime alone received the agent seed and that the web project had no database login. Only an empty 404 page was published at each build URL. None of the five projects had an active production target or a Git link.

The private candidate inventory passed the declaration check. Its disabled GitHub slots reserve names only. The historical inventory still fails because of the shared database login. The local recovery file uses Windows account protection and has no verified independent copy. Before release, verify the running service identities, separate backup destinations, provider registrations and recovery from another device. No application traffic, historical keys or historical data moved.

## Launcher compatibility

The [scoped launcher](../scripts/environment.mjs) accepts `ONLEASH_` in place of `LEASH_` for existing service inputs. For example, `ONLEASH_API_URL` in the root file supplies `LEASH_API_URL` to the web process. Use one spelling per source. Conflicting values within one source stop startup. Process settings override the root file, including explicit empty values. The launcher still filters each service independently.

Settings already named `ONLEASH_`, including action enablement, keep their exact names. Direct deployments, Compose and tools that bypass the launcher still need their documented environment names.

## Boundary review on 22 December 2026

The local owner preview used its own Compose database volume. The dashboard and API responded at the historical hosted origins, and the published API signing keys differed from preview. The hosting inventory showed production variables and a linked database project. A matching project name or successful health response does not prove which database an application uses.

The first private inventory failed validation because no independent staging environment could be identified. Confirm the hosted database binding, per-service grants, secret separation, backup destinations and provider registrations before closing BASE-009. Do not copy production settings to staging. A second local Compose project can rehearse an upgrade but cannot establish hosted isolation.

## Staging database rehearsal

On 22 December 2026 the free staging database was provisioned separately from the historical hosted database. Only the dedicated migration project received the database integration. The API, worker, web and managed runtime projects are separate. Project creation alone does not establish deployed origins or tested permissions.

Use the direct Neon endpoint with the `leash` schema. The [database client](../apps/api/src/database.ts) requires certificate verification with system trust and caps each process at five connections. Keep the migration credential out of runtime projects. Use separate restricted logins before starting any services.

The empty PostgreSQL 18 database applied 34 migrations in 5.631 seconds. A second migration and ledger verification took 0.657 seconds. The first run landed in the default schema because the proxy ignored the standalone search path. A transaction moved the 52 tables and 12 functions into the empty `leash` schema, verified the ledger and left the public schema empty. Migration replay passed again. The client now sends the schema in PostgreSQL startup options and checks the effective schema before migration or readiness. The [connection checks](../apps/api/test/database-config.test.ts) passed and the application verified the ledger over authenticated TLS 1.3. Local DNS required a process-only resolver fallback for the public endpoint. This run measured no competing writes. Check populated upgrades, effective grants and service connectivity before release.

## Restricted staging logins

[Service grants](../scripts/service-grants.sql) target a dedicated database with the full ledger in the `leash` schema. As schema owner, provision two fresh roles named `onleash_api` and `onleash_worker` without inherited memberships, database creation, role creation, superuser or row security bypass. Apply the file inside a transaction while services are stopped. Inspect existing grants and memberships before reuse. The script revokes public access within the application schema. It is separate from Supabase hardening and local Compose.

The API can authenticate users and create proposals. Only the worker can charge executions and insert action receipts. Some PostgreSQL row locks require column update permission. Statement triggers reject worker updates on tables where that permission exists solely for locking. Keep these logins separate and never grant them membership in other roles.

On 22 December 2026 both restricted logins verified ledger 0034 directly over TLS. The API read an empty account set. The worker ran bounded cleanup, check claims, delivery claims and research polling against empty queues. Neither login could modify the ledger or create schema objects. [Disposable fixtures](../apps/api/test/privileges.test.ts) verify role separation, repeated grant application and rejection of lock-only updates. A [synthetic proposal](../apps/api/test/service-grant-fixture.sql) used both roles in a transaction on the isolated staging database. The API approved a proposal, the worker recorded usage and a receipt, and the API read back the decision and four transitions. Rollback left no organization or receipt. There was no provider call. Full service workflows and backup controls remain open. Do not enable external dispatch.

The grant script checks both roles before its first revoke. It rejects missing roles, elevated attributes, inheritance, membership in any other role and ownership recorded anywhere in the cluster. A role with inheritance disabled can still use an authorized role switch. Inspect the reported configuration with the database owner and provision dedicated roles if needed. Review direct grants and actual connection identities separately.

## Staging update

On 23 December 2026 the isolated staging database reached ledger 0038. A rollback rehearsal verified removal of the new review function. Application, grants, replay and readiness passed. Neither runtime role could update or delete action reviews. The organization and account tables were empty. No hosted retention job ran.

On 22 December 2026 staging reached ledger 0035 after a transactional rollback rehearsal. Both runtime roles still lacked execution charge deletion rights. The application projects have distinct assigned origins and scoped credentials. No application rollout or external dispatch was performed.

The historical hosted API returned success on two readiness requests. Aggregate ledger reads on the linked hosted project increased by two and stayed stable during the surrounding control samples. The legacy deployment still has a shared database credential slot for API and worker. Inventory validation remains blocked until separate production bindings are verified.

## Staging ledger 0042

On 24 December 2026 the staging migration project connected directly to the isolated Neon database. The client verified its endpoint certificate over TLS 1.3. The server-side connection view reported no TLS on the backend leg. The client check covers the connection to the proxy only. Confirm provider transport controls before using sensitive data.

The ledger matched migrations 0001–0038. The staging API and worker projects had no deployments or active database sessions. The [role fixture](../apps/api/test/service-grant-fixture.sql) ran against migrations 0039–0042 and the updated grants inside a rollback transaction. The database administrator temporarily enabled role switching for its own session in the transaction. The API created one request across two submissions and could read the digest. The worker changed request state. Neither could erase the payload. The proposal, usage, receipt and transition checks passed. Rollback restored ledger 0038, removed the fixture and restored the administrator's original memberships.

The final transaction locked and checked every application table except the ledger and action cursor for emptiness, applied the four migrations and reapplied grants. Migration replay and readiness passed. A new connection confirmed ledger 0042 and zero accounts, organizations and requests. Only the API could insert sessions and only the worker could insert receipts. Neither could update the ledger or delete requests.

The staging projects keep their service credentials hidden. The role fixture verifies database privileges. Actual service login identities, provider backup expiry and production separation remain open. No staging service was deployed or external operation dispatched.

### Local write blocking during migration 0042

On 29 December 2026, [the load trial](../apps/api/test/migration-load.mjs) at `c537db2` upgraded three separate PostgreSQL 17 schemas from 0041 to 0042 on Windows. Each held 50,000 synthetic completed requests for one organization. A second connection attempted one insert after the migration acquired an exclusive table lock. The trial checked the full migration ledger, all backfilled key digests against the preserved fixture keys and the new insert's digest and cleared raw key.

| Run | Migration (ms) | Insert round trip (ms) | Observed writer wait (ms) | Index activity window (ms) |
| --- | ---: | ---: | ---: | ---: |
| 1 | 2,271 | 2,125 | 1,956 | 343 |
| 2 | 2,092 | 2,057 | 1,897 | 338 |
| 3 | 2,477 | 2,444 | 2,389 | 341 |

The insert waited for most of the upgrade. The observer samples PostgreSQL lock and index progress views with a five-millisecond pause between queries. Writer wait spans the first and last observations of an ungranted write lock. The index window spans the first and last samples of index creation on the table and can include gaps between builds. Neither interval gives exact per-statement timing.

### Local migration through 0046

30 December 2026 · OPS-004 · Three disposable schemas on PostgreSQL 17.9 for Windows. Each started at 0041 with 50,000 completed requests and 10,001 active GitHub bindings. Each run verified all 46 migration checksums, every backfilled digest and the concurrent insert. Only one of the six connection fixtures matched a live grant. The owner kept this populated trial local.

| Run | Migration (ms) | Insert round trip (ms) | Observed writer wait (ms) | Request index window (ms) |
| --- | ---: | ---: | ---: | ---: |
| 1 | 1,953 | 1,813 | 1,769 | 306 |
| 2 | 2,272 | 2,236 | 2,177 | 321 |
| 3 | 2,074 | 2,040 | 1,861 | 244 |

The [load trial](../apps/api/test/migration-load.mjs) compares index object IDs before and after migration to include replacements and indexes created by constraints. After the upgrade, it adds 10,000 synthetic rows to each new table and times each warm REINDEX separately. These timings include local round trips. They cannot be added to estimate the migration window. The table reports base table row counts, including rows outside partial indexes.

| Index | Rows | Run 1 (ms) | Run 2 (ms) | Run 3 (ms) |
| --- | ---: | ---: | ---: | ---: |
| `agent_requests_organization_id_key_digest_key` | 50,001 | 118.56 | 122.52 | 83.30 |
| `custom_role_names` | 10,000 | 7.17 | 7.35 | 6.94 |
| `github_active_workspace_repo_id` | 10,001 | 6.40 | 6.59 | 5.97 |
| `github_active_workspace_repository` | 10,001 | 8.34 | 9.08 | 7.43 |
| `github_active_workspace_slot` | 10,001 | 6.19 | 8.27 | 6.37 |
| `notification_due` | 10,000 | 4.89 | 5.31 | 4.45 |
| `platform_custom_roles_pkey` | 10,000 | 5.83 | 7.96 | 5.66 |
| `platform_notifications_pkey` | 10,000 | 6.61 | 7.25 | 5.88 |
| `platform_registration_reviews_case_ref_key` | 10,000 | 8.89 | 10.91 | 6.93 |
| `platform_registration_reviews_pkey` | 10,000 | 6.14 | 8.02 | 5.75 |
| `registration_review_lookup` | 10,000 | 14.45 | 16.42 | 14.95 |
| `request_content_expiry` | 50,001 | 62.79 | 64.60 | 66.15 |

The current load rehearsal upgrades 0041 through 0046. To repeat, build packages and the API with `pnpm build:packages` and `pnpm --filter @leash/api build`. Set `TEST_DATABASE_URL` to disposable PostgreSQL 17 on `127.0.0.1` without a tunnel or URL parameters. Run `pnpm test:migration-load`. It needs schema creation privileges, removes its private schema on exit and rejects insufficient samples. Discard the instance if interrupted.

For OPS-004, measure representative data and concurrent writes on disposable local PostgreSQL at the starting revision. Capture individual index durations, writer latency, hashes and restricted service permissions. Never rewind the deployed ledger. The local timings cannot determine a hosted maintenance window.

## Staging project bindings

On 28 December 2026 a read-only review found five staging projects. The connected Neon account returned no matching staging project. Vercel listed one available Neon resource linked only to the staging migration project. Its 23 integration settings appeared only in Development. The other four projects listed settings only in their own Production scope, with no Preview variables. These labels refer to scopes within staging.

| Staging service | Settings | Credential boundary |
| --- | ---: | --- |
| API | 9 | Restricted database login, signing, setup and runtime settings, external worker flag |
| Worker | 8 | Restricted database login, signing, setup and runtime settings |
| Web | 2 | Web and API origins only |
| Runtime | 3 | Runtime origin, shared runtime credential and agent seed |

No project listed GitHub or OAuth variables. The private inventory passed the [environment check](../scripts/check-environments.mjs) for distinct origins, databases and secret references. The [runtime probes](retired-environment.md#runtime-result) verified the two database identities. The metadata review did not inspect data or reveal secret values. On 30 December the [staging upgrade](RELEASE-CHECKLIST.md#staging-upgrade-to-0046) checked for empty application tables, provisioned new signing, setup, seed, runtime and ingress material for Preview and verified the two dedicated logins against ledger 0046. The table above describes the earlier inventory. Dispatch remains disabled.

On 24 December 2026, separate unpromoted builds in the staging API and worker projects ran the [read-only binding check](../apps/api/src/service-binding.ts). Each project used its own configured database secret. The API authenticated as `onleash_api` and the worker as `onleash_worker`. Both connections matched the staging migration endpoint, database, schema and all 42 migration checksums. Neither login had role memberships, elevated attributes, schema creation rights, ledger mutation rights or request deletion rights. The API could insert sessions. Only the worker could insert receipts and execution charges. Actions were disabled.

### API and worker startup

Direct Neon deployments require `ONLEASH_DATABASE_FINGERPRINT` from the migration project on both services. Follow the binding procedure below to obtain it independently. Keep `DATABASE_SCHEMA=leash`. Use the dedicated `onleash_api` login with `LEASH_EXTERNAL_WORKER=true` on the API and the `onleash_worker` login with the flag unset on the worker. Keep the action signing key exclusively on the worker. The scoped launcher strips that key from split API processes. Configure directly hosted projects separately.

[Service readiness](../apps/api/src/service-binding.ts) checks the endpoint before querying the service pool. The API checks at startup and on readiness requests. Worker queues share a successful database check for up to five seconds. The dedicated worker checks before starting and before each new claim, even with file heartbeats disabled. A scheduled drain checks before each round and before maintenance. A failed check prevents new claims and heartbeat renewal. Work already claimed can finish. The next successful check allows polling to resume. Operators must still supervise expired health signals.

The API needs read access to provider, marker and review time in the registration ledger. The worker needs no access. Neither role may read private case details, modify registration reviews or change provider suspensions. Apply the matching [grants](../scripts/service-grants.sql) before starting services. Non-Neon installations without a fingerprint continue to use migration readiness alone. Passing these checks does not resolve [backup retention](retention.md#recovery-copy-inventory) or authorize deployment.

Readiness checks individual column grants as well as table grants. Neither service may change migration checksums, rewrite receipts or delete execution charges. Only the worker can append receipts and charges. Worker cleanup reads the identifiers and deadlines listed in the grant script, with full token reads for validation. The worker cannot read organization key hashes, owner accounts, identities, passkeys or suspension records. If these checks fail, compare effective permissions with the [role tests](../apps/api/test/privileges.test.ts) before restarting a service.

### Verify a service database binding

Use the [same command](../apps/api/src/verify-binding.ts) for the production candidate. Build the API and keep its migration directory alongside `dist`. Run these commands from the API directory under three separate service identities.

1. In the migration project, run `node dist/verify-binding.js fingerprint` with the direct Neon endpoint in `DATABASE_URL_UNPOOLED` or `LEASH_MIGRATION_DATABASE_URL`. Transfer only the resulting fingerprint to the service checks. Keep credentials and fingerprints out of public logs.
2. In the API project, run `node dist/verify-binding.js api "$EXPECTED_FINGERPRINT"`. In the worker project, run `node dist/verify-binding.js worker "$EXPECTED_FINGERPRINT"`. Use each service's own `DATABASE_URL`, set `DATABASE_SCHEMA=leash` and keep `ONLEASH_ACTIONS_ENABLED=false`. Neither service should have migration credentials.
3. Require both commands to exit successfully. They read the ordered checksums from the shipped migrations, then check the login, role attributes, membership and grants in a read-only transaction. On failure check the project, direct endpoint, TLS options, ledger and permissions privately. Keep the checks and migration files outside static output. Disable automatic domain promotion for verification builds.

This establishes the build environment's database authority. Verify runtime identity and routing during the full service rollout. The historical production project still shares one database configuration between the API and worker.

## Verify a candidate inventory

Run the included synthetic check with `node scripts/check-environments.mjs docs/environments.example.json`. For a candidate, use a separately maintained, redacted JSON inventory outside the repository with the same fields. Pass only its file path. Never supply an environment file, DSN, credential, personal identifier or private key. The checker does not load environment files, resolve references or contact providers.

- Enter each bare public web and API origin. Only local preview may use HTTP, with `localhost` or `127.0.0.1` as the host. The [API](../apps/api/src/app.ts) and [connection schema](../packages/shared/src/platform.ts) reject HTTP on other loopback hosts. The checker compares canonical origins across all services. Align `LEASH_WEB_URL`, `GITHUB_LOGIN_WEB_ORIGIN` and `ONLEASH_GITHUB_WEB_ORIGIN` with the web origin. Align `PUBLIC_API_URL` with the API origin. Verify that internal `LEASH_API_URL` and `LEASH_RUNTIME_URL` route only within that environment.
- Assign each actual database resource one stable `db:` label independent of user, schema, connection pooler or DNS alias. Compare the backing resource IDs in the hosting console. A new schema in the same database does not establish isolation.
- Use `ref:<environment>/<label>` for each secret slot below. Reserve separate labels for disabled integrations without issuing credentials. Reuse one label for the same underlying credential. Only preview permits a shared API and worker login. Confirm that no secret versions or signing identities are copied across environments.
- Run `node scripts/check-environments.mjs /private/path/inventory.json` and record revision, reviewer, date and pass/fail only. A pass checks declarations. Verify actual targets, secret bindings, backup destinations and restricted grants independently before claiming deployment isolation.

## Secret references

The [service scopes](../scripts/environment.mjs) and [local Compose file](../compose.local.yaml) determine process inputs. These labels cover the workspace preview and planned GitHub path.

| Inventory slot | Configuration and use |
| --- | --- |
| migrationDb | `LEASH_MIGRATION_DATABASE_URL` or local initializer administrator, restricted to migrations |
| apiDb, workerDb | `DATABASE_URL` per service. Hosted role separation requires SEC-004 verification |
| signing, setup | `LEASH_SIGNING_KEY` or `LEASH_SIGNING_KEY_FILE`, and `LEASH_SETUP_SECRET` for the same deployment |
| runtime, agentSeed | `LEASH_RUNTIME_SECRET` for internal requests and `LEASH_AGENT_SEED` confined to the managed runtime |
| githubLogin | `GITHUB_LOGIN_CLIENT_SECRET` for personal login |
| githubInstall, githubWebhook | `ONLEASH_GITHUB_CLIENT_SECRET` and `ONLEASH_GITHUB_WEBHOOK_SECRET` for installation verification and events |
| githubSigning | `ONLEASH_GITHUB_PRIVATE_KEY` for the isolated worker |

Keep the separate legacy qualification app, sample portal, chain wallets, receipt executor and prototype scheduler disabled outside their isolated configurations. If enabled, review their database, provider and signing boundaries separately. This checker does not cover those services or prove credential custody and rotation.

On 22 December 2026 migration 0036 passed a staging rollback rehearsal, application, replay and readiness verification. Both restricted logins lacked DELETE on recovery history. No cleanup was applied.

## Production rollback rehearsal

22 December 2026. A temporary encrypted logical backup of the application schema restored into a network-disabled PostgreSQL instance with memory-backed storage. All 36 table counts matched the export, 36 tables had row security, all 38 foreign keys revalidated and the 11 ledger checksums matched the repository. The trial granted queue lease updates only to a test worker and session insertion only to a test API role. Both could read the ledger. Rolling back removed both trial roles and policies and restored the original runtime read check. The disposable instance and backup files were removed after verification.

This tested representative database permissions only. [Vercel services](https://vercel.com/docs/services) share project environment variables. Separate worker deployment requires verified custody of the existing signing and runtime secrets. No confirmed recovery source was available. Keep the current service running and the inventory check open. Before any cutover, take a fresh backup, verify restoration and rehearse the complete deployment rollback with matching secrets and schema. No production role or application configuration changed.
