# Environment boundaries

The [owner preview](owner-preview.md) runs locally. The [example inventory](environments.example.json) defines separate namespaces for a candidate rollout. Staging and production names are placeholders. The checks below cover only the resources visible in the selected accounts. Earlier hosted demo resources do not establish a production boundary.

| Environment | Public traffic | Database and credentials |
| --- | --- | --- |
| Preview | Local web and API on localhost ports 3000 and 3002 | Dedicated Compose PostgreSQL volume and local key volumes. API and worker currently share a restricted login. |
| Staging | Independent HTTPS web and API origins with matching callback registrations | Separate database, synthetic users, test installations, staging secret namespace and isolated backups. Provisioning remains open under OPS-002. |
| Production | Separate HTTPS origins and production-only provider registrations | Independent database, access policies, credential namespace and backups. Confirm resource IDs and grants before cutover. |

## Boundary review on 22 December 2026

The local owner preview used its own Compose database volume. The dashboard and API responded at the historical hosted origins, and the published API signing keys differed from preview. The hosting inventory showed production variables and a linked database project. A matching project name or successful health response does not prove which database an application uses.

The private inventory failed validation because no independent staging environment could be identified. Confirm the hosted database binding, per-service grants, secret separation, backup destinations and provider registrations before closing BASE-009. Do not copy production settings to staging. A second local Compose project can rehearse an upgrade but cannot establish hosted isolation.

## Verify a candidate inventory

Run the included synthetic check with `node scripts/check-environments.mjs docs/environments.example.json`. For a candidate, use a separately maintained, redacted JSON inventory outside the repository with the same fields. Pass only its file path. Never supply an environment file, DSN, credential, personal identifier or private key. The checker does not load environment files, resolve references or contact providers.

- Enter each bare public web and API origin. Only local preview may use loopback HTTP. The checker compares canonical origins across all services. Align `LEASH_WEB_URL`, `GITHUB_LOGIN_WEB_ORIGIN` and `ONLEASH_GITHUB_WEB_ORIGIN` with the web origin. Align `PUBLIC_API_URL` with the API origin. Verify that internal `LEASH_API_URL` and `LEASH_RUNTIME_URL` route only within that environment.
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
