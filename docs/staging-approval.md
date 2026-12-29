# Isolated staging approval

On 27 December 2026 the owner approved the two checks and cleanup at zero cost. Preflight stopped before upload. No hosted configuration change, deployment or traffic switch occurred. The previous build checks could not establish what a running function actually sees.

## Runtime result

28 December 2026, 06:07 UTC, b35f3c2. The owner confirmed personal non-commercial use. Both existing restricted logins were available through the staging Neon console. Neither required rotation. The local precheck used a separate DNS lookup after the system resolver failed, retaining hostname and certificate verification.

Each protected Preview received only its own service login and temporary probe settings. Anonymous requests redirected to Vercel authentication. Each authenticated POST returned HTTP 200 with the expected revision. The API verified onleash_api and the worker verified onleash_worker against the independent migration endpoint fingerprint, grants and all 42 migration checksums. These diagnostics did not run a worker loop or exercise application sign-in.

Revoked both temporary automation secrets and removed both deployments. Each endpoint returned HTTP 404. Neither project retained Preview variables or automation secrets. The four older staging builds remained in place. Temporary encrypted local credentials were removed. No production changes or paid upgrades.

## Initial preflight on 27 December

Both staging projects were present. A read-only listing for each Preview scope reported zero variables. The database URL, schema and action flag were listed only in the Production scope of each staging project. These are Vercel environment labels inside staging. The Hobby account reported available function and compute allowances. The Neon resource linked to staging migrations matched the inspected resource ID and reported Free and available. The integration balance command supplied no usage figures. On 27 December the signed-in Neon dashboard showed less than 1 CU-hour, 40 MB of storage and 1 MB of network transfer for the sole staging branch since 22 December. These figures are within the [published Free limits](https://neon.com/pricing). Usage can lag. Recheck at deployment along with Vercel build capacity and plan eligibility.

At b4405f7 a disposable PostgreSQL 17 instance accepted both dedicated logins with the 42 shipped migrations and staging grants. The local probe used a local database connection in place of the Neon transport. Swapped service identities failed. Assigning an unrelated table to either role caused a generic 503, and removing that table restored the 200 result. This exercise did not access hosted data or verify a live Neon endpoint.

The [project metadata](https://vercel.com/docs/rest-api/reference/endpoints/projects/find-a-project-by-id-or-name) for both projects reported `ssoProtection.deploymentType=all_except_custom_domains`, no Git link and zero Preview variables. Use only the generated Preview URLs. Verify anonymous access is blocked on each actual URL before sending an authenticated request. This check remains pending because no deployment was created.

The owner authorized temporary staging access for the two checks only. Both restricted database URLs are marked sensitive in Vercel. Their saved values cannot be read back through the [dashboard or API](https://vercel.com/docs/environment-variables/managing-environment-variables). The connected Neon organization did not list the Vercel-managed staging project. Access through the staging console resolved this blocker on 28 December. See the [runtime result](#runtime-result) and [subsequent scope review](environment-boundaries.md#staging-project-bindings).

For any future approved retry, supply the existing restricted staging logins privately to their respective temporary deployments. Confirm the independent migration fingerprint and scope of any branch overrides. Never post credentials in an issue or chat. Do not broaden Production variables, change database roles or promote the probes to work around missing Preview settings. If credentials must be issued or rotated, that requires separate approval.

## Approved scope

Two temporary, protected Vercel Preview deployments to the existing **staging API** and **staging worker** projects, one per project. Each exposes only a diagnostic at `/api/check` plus static robots metadata. Budget is **$0**. Use only the existing staging Neon project and dedicated restricted roles. Do not buy capacity, create paid resources, alter production, link Git, enable dispatch or grant repository access. No migrations or customer data.

These checks run the [existing read-only verification](../apps/api/src/service-binding.ts) inside two functions. The worker check does not start a polling worker. This approval does not launch the site or sign-in flow.

## Stop conditions before upload

1. Confirm [Hobby eligibility](https://vercel.com/legal/terms) for personal or non-commercial use, free plans and sufficient unused quota for two builds, two short function runs and database wake-up. Check the current [Neon allowance](https://neon.com/pricing) and actual account usage. Stop on any uncertainty about eligibility or charges. No paid upgrades.
2. Match both project IDs and the database fingerprint against independent staging records. Exclude the historical service, migration project and production candidate. Confirm the project owners, preview-only environment scopes, existing [Vercel Authentication](https://vercel.com/docs/deployment-protection/methods-to-protect-deployments/vercel-authentication), and no automatic promotion. Stop if a project is missing, publicly accessible or has inherited production secrets.
3. Require the staging API and worker to already have their own restricted direct Neon login available. Use the [migration project's fingerprint](environment-boundaries.md#verify-a-service-database-binding), never a fingerprint computed from the service being tested. Stop if the only available login has migration authority. Do not change roles or reuse a credential across services.

## Operator procedure after approval

1. Run `node scripts/prepare-staging.mjs` from the reviewed commit. Inspect the emitted revision and each new folder. The [packager](../scripts/prepare-staging.mjs) selects committed source, migrations, package manifests and build inputs. Never upload the working checkout or a directory used for local builds. Each fresh folder must have one function, no daemon, no project link and no private environment files. Avoid the historical production deployment script.
2. In each matching Preview scope, check `DATABASE_URL`, `DATABASE_SCHEMA=leash` and `ONLEASH_ACTIONS_ENABLED=false`. Set temporary `STAGING_PROJECT_ID`, `STAGING_DATABASE_FINGERPRINT` and an independently generated 32-byte random `STAGING_PROBE_TOKEN` encoded as lowercase hex. Use a separate token per project. Require [system variables](https://vercel.com/docs/environment-variables/system-environment-variables) for deployment environment and project identity. Keep all values private. Stop if any required change would affect another deployment.
3. Deploy each clean folder to its matched Preview target. Confirm an unauthenticated visitor is stopped by the platform. From an authenticated operator session send one POST per endpoint with its token as a Bearer credential, never in the URL. Disable redirects. Expect HTTP 200, the matching fixed role, reviewed Git revision and the migration count shipped with that revision. A 404 or 503 fails verification. Do not weaken protection to obtain a passing result.
4. Save only revision, time, roles, migration counts and outcome. Remove just the two temporary deployments and their newly added probe settings after the check, including on failure. Verify the endpoints no longer respond successfully. Preserve pre-existing settings. Stop and report any cleanup failure.

## Full staging rollout requires a separate decision

Vercel [daemon limits](https://vercel.com/docs/daemons/limits) exclude preview deployments. A continuously running worker would also consume shared memory quota and keep a database awake beyond [Neon's idle window](https://neon.com/docs/guides/scale-to-zero-guide). For a later supervised trial, use a time-limited worker on a dedicated operator machine with staging-only credentials. Verify protected web-to-API and API-to-runtime routing, service identities, health, synthetic sign-in and revocation, worker shutdown and database idle recovery before considering wider access. Keep external writes disabled. Confirm separate backups and provider registrations for staging and the candidate before closing BASE-009.
