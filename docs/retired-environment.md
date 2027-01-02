# Retired environment records

Historical evidence only. The owner removed staging from the release path on 30 December 2026. Previous approvals do not authorize future deployments.

## Removal on 30 December 2026

After explicit owner approval, the operator checked all five project IDs, team ownership, Git links and domains. The Neon integration belonged only to the migrations project. Vercel confirmed removal of the web, API, worker and runtime projects, disconnection and deletion of the Neon resource, and removal of the migrations project. A second inventory showed no staging projects or database. The production and candidate projects remained listed and the candidate Neon resource was available. Provider recovery copies follow the [retention policy](retention.md#recovery-copy-inventory).

## Earlier upgrade approval

On 30 December 2026 the owner approved the [isolated database upgrade](RELEASE-CHECKLIST.md#staging-upgrade-to-0046), staging-only configuration and protected synthetic testing at zero cost after isolation checks. Registration, external writes, production changes and paid upgrades remain outside that approval.

The owner separately approved adding Preview to the existing sensitive `DATABASE_URL` in the staging API and worker projects. Each login stayed in its own project and retained its existing staging Production scope. Passwords stayed unchanged.

## Earlier diagnostic approval

On 27 December 2026 the owner approved the two checks and cleanup at zero cost. Preflight stopped before upload. No hosted configuration change, deployment or traffic switch occurred. The previous build checks could not establish what a running function actually sees.

## Runtime result

28 December 2026, 06:07 UTC, b35f3c2. The owner confirmed personal non-commercial use. Both existing restricted logins were available through the staging Neon console. Neither required rotation. The local precheck used a separate DNS lookup after the system resolver failed, retaining hostname and certificate verification.

Each protected Preview received only its own service login and temporary probe settings. Anonymous requests redirected to Vercel authentication. Each authenticated POST returned HTTP 200 with the expected revision. The API verified onleash_api and the worker verified onleash_worker against the independent migration endpoint fingerprint, grants and all 42 migration checksums. These diagnostics did not run a worker loop or exercise application sign-in.

Revoked both temporary automation secrets and removed both deployments. Each endpoint returned HTTP 404. Neither project retained Preview variables or automation secrets. The four older staging builds remained in place. Temporary encrypted local credentials were removed. No production changes or paid upgrades.

## Preflight result

Both staging projects were present. A read-only listing for each Preview scope reported zero variables. The database URL, schema and action flag were listed only in the Production scope of each staging project. These are Vercel environment labels inside staging. The Hobby account reported available function and compute allowances. The Neon resource linked to staging migrations matched the inspected resource ID and reported Free and available. The integration balance command supplied no usage figures. On 27 December the signed-in Neon dashboard showed less than 1 CU-hour, 40 MB of storage and 1 MB of network transfer for the sole staging branch since 22 December. These figures are within the [published Free limits](https://neon.com/pricing). Usage can lag.

At b4405f7 a disposable PostgreSQL 17 instance accepted both dedicated logins with the 42 shipped migrations and staging grants. The local probe used a local database connection in place of the Neon transport. Swapped service identities failed. Assigning an unrelated table to either role caused a generic 503, and removing that table restored the 200 result. This exercise did not access hosted data or verify a live Neon endpoint.

The [project metadata](https://vercel.com/docs/rest-api/reference/endpoints/projects/find-a-project-by-id-or-name) for both projects reported `ssoProtection.deploymentType=all_except_custom_domains`, no Git link and zero Preview variables. Use only the generated Preview URLs. Verify anonymous access is blocked on each actual URL before sending an authenticated request. This check remains pending because no deployment was created.

The owner authorized temporary staging access for the two checks only. Both restricted database URLs were marked sensitive in Vercel. Their saved values cannot be read back through the [dashboard or API](https://vercel.com/docs/environment-variables/managing-environment-variables). The connected Neon organization did not list the Vercel-managed staging project. Access through the staging console resolved this blocker on 28 December. See the [runtime result](#runtime-result) and [subsequent scope review](environment-boundaries.md#staging-project-bindings).
