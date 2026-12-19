# Supabase database setup and operation

Owner: sam. Project created and linked with pinned Supabase CLI **3.5.0** on 2026-12-04 at the user's request. This records the earlier hosted setup. The [Docker preview](owner-preview.md) uses local PostgreSQL 17. For a new hosted candidate follow [change review](change-review.md) and recheck grants on every bundled table. No application data is copied from local test fixtures.

**Please take note — significant change:** the application database is hosted in Supabase's private `leash` schema and the API uses a restricted SQL login. **Impact:** hosted credentials and schema must be configured separately from administrator migrations. **Action required:** follow this guide; djay must isolate an independent development API or use the shared deployment's canonical secrets, not mix independent signing/setup keys in one schema.

## Project and free-tier boundary

- Organization: `Leash` (`trzvzglmwdyziisyonbn`); project: `leash` (`shnmpodizdrwtgayfeds`), Mumbai / `ap-south-1`.
- [Project dashboard](https://supabase.com/dashboard/project/shnmpodizdrwtgayfeds). Public project metadata is in `supabase/project.json`; credentials and CLI link/cache state are not committed.
- Created in a new organization with default free provisioning, without selecting paid compute, HA, add-ons, paid IPv4 or an upgrade. Current [Free limits](https://supabase.com/pricing) are two active projects per eligible owner/admin, 500 MB database/project, 5 GB egress, and pausing after a week of inactivity. [Billing is organization-scoped](https://supabase.com/docs/guides/platform/billing-on-supabase). At limits/pause, resume within free limits or report unavailable; do not buy an upgrade or automate artificial keep-alive traffic.
- The user's other organizations/projects were inspected read-only and remain untouched. The local Docker database/volume was retained; it is not the application's configured `DATABASE_URL` anymore.

## Connection and permissions

Use the **session pooler**, `aws-0-ap-south-1.pooler.supabase.com:5432`, obtained from the CLI link response. The long-running backend needs its existing session/prepared-statement behavior; transaction pooling on port 6543 is rejected. The per-process hosted pool is bounded to five connections. See [Supabase connection guidance](https://supabase.com/docs/guides/database/connecting-to-postgres).

The single private root `.env` holds the `leash_sam` SQL password/DSN and `DATABASE_SCHEMA=leash`. `loadConfig` defaults the schema to `public` for old/local configurations; tests can still pass their explicit throwaway schema. The CLI and API entrypoint both select the configured schema. No Supabase JS client, service-role key or browser database access is introduced.

The public Supabase CA is bundled at `apps/api/certs/prod-ca-2021.crt`; its source is the [official Studio certificate URL configuration](https://github.com/supabase/supabase/blob/a63ccbad12afe3eda9da0598ffe55bfd0fb92510/apps/studio/hooks/custom-content/custom-content.json). SHA256 fingerprint: `80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA`; valid until 2031-04-26. Certificate/key-material rules must not mistake this public `.crt` for a secret. The client requires CA and hostname verification, overriding weaker URL modes; never set `rejectUnauthorized: false`. Remote SSL enforcement was enabled and read back as applied. Follow [Supabase's SSL docs](https://supabase.com/docs/guides/platform/ssl-enforcement) when rotating the trust anchor. `pg_stat_ssl` behind the pooler describes its server-side connection, not the client-to-pooler TLS session; no end-to-end upstream TLS claim is made from that field.

The schema is not exposed to the Data API, and `anon`, `authenticated`, `service_role` and `PUBLIC` receive no access to its tables/functions. The 24 application/ledger tables present then had RLS after applying migrations 0002 and 0003 on 2026-12-05. A NOLOGIN group, `leash_app`, has only backend SELECT/INSERT/UPDATE/DELETE and needed sequence use; per-service login `leash_sam` inherits it, without superuser/createdb/createrole/replication/bypassrls rights. The migration ledger is SELECT-only for that runtime group. No CREATE privilege is granted on the schema.

RLS allows the backend group to operate across application organizations; it is not Supabase-user/tenant authorization. Organization scoping remains enforced by the tested Leash API. The Data API roles cannot use this policy or reach the schema. See [Supabase API security](https://supabase.com/docs/guides/api/securing-your-api).

## CLI and migration workflow

The changelog was checked before setup: CLI 3.4+ initializes `supabase/config.jsonc`, so this repository uses that format. The config validates with 3.5.0. This task deliberately keeps the existing checksummed `apps/api/migrations/0001_onboarding.sql` as the application migration source; it was not edited. Supabase migration/seed automation is disabled in the local config. Do not add a second migration history with `supabase db push`, `db reset`, or a new Drizzle/Supabase schema copy.

After installing the frozen workspace lockfile:

```powershell
pnpm exec supabase --version
pnpm exec supabase login
pnpm supabase:link
pnpm exec supabase config validate
```

Each contributor signs in with their own Supabase identity/token and appropriate project access. Never share a CLI access token through Git/chat. Linking alone does not supply SQL access. To bootstrap the canonical schema in an authorized empty project:

```powershell
pnpm exec supabase db query --remote --file supabase/bootstrap.sql --yes
```

An administrator separately provisions per-service login credentials and stores them privately. The committed SQL contains no passwords. Store administrator settings in root `.env` as `LEASH_MIGRATION_DATABASE_URL` and `LEASH_MIGRATION_DATABASE_SCHEMA`. Only the explicit migration scope maps these to the CLI database settings; there is no fallback from ordinary service credentials. Then apply the tracked idempotent permissions/RLS setup:

```powershell
pnpm --filter @leash/api db:migrate
pnpm exec supabase db query --remote --file supabase/harden.sql --yes
pnpm exec supabase db advisors --remote --type security --level warn --fail-on error
```

The root file holds both roles under distinct names; keep service `DATABASE_URL`/`DATABASE_SCHEMA=leash` separate from the migration variables. The running API must receive only the restricted runtime DSN, report-signing key path, setup secret and other documented runtime variables. Do not give administrator DSNs to Vercel frontend builds, agent containers, runtime services or another contributor's local clone. Hosted setup scripts target `leash`; do not apply them blindly to an independently named developer schema.

The user subsequently reset the project `postgres` password in the dashboard, ran the hidden-input sync helper, and the updated administrator DSN was verified with a read-only query. The independent `leash_sam` runtime readiness still passed. For future resets, update `LEASH_MIGRATION_DATABASE_URL` in the protected root `.env` through the reviewed hidden-input workflow; preserve the session-pooler host/admin username and percent-encode reserved password characters. Do not recreate a separate migration env file or change the service SQL credentials. Treat saved administrator credentials as stale after any reset until locally synchronized and verified. Do not send the password in chat.

Start the API with `pnpm --filter @leash/api start`, which selects only its service settings from root `.env`. `GET /ready` checks the hosted migration ledger/database and continues to report missing product adapters. `organization` creates a new real organization/key; save that key privately if invoked and do not rerun it as a lookup.

## Independent development and Vercel

One shared request database represents one deployment: all serving instances must use the same setup/signing identity or an explicitly coordinated key set. Independent developer signing keys cannot safely serve one schema's requests. For an independent local API, use a separately provisioned private schema/role or a separate free Supabase development project and run the same application migration there.

The reusable platform is deployed on Vercel as of 2026-12-05; see [current deployment operations](vercel-deployment.md). Keep the Next.js frontend's server-only API URL separate from SQL credentials. The current Fastify HTTP listener and polling workers need an explicit deployment layout: [Vercel Daemons](https://vercel.com/docs/daemons) now support long-running workers on Hobby within quotas, while [background-worker guidance](https://vercel.com/docs/background-workers) pairs them with HTTP Functions/Services. The HTTP function, separate non-root worker container, canonical environment-secret loading and hosted verification are now implemented. Each process has at most five SQL connections; this is a bounded demo configuration, not load-tested capacity. API readiness, public signing identity, hosted connection flow and a signed worker result were verified. See [deployment details and quota limits](vercel-deployment.md).

## Verification and rollback

Actual hosted evidence: SQL connection as `leash_sam`, `current_schema=leash`, no bypassrls, strict verified client TLS; compiled `buildApp` readiness returned 200. A transaction inserted/read/locked an organization row with `FOR UPDATE SKIP LOCKED`, then rolled back; no verification row remained. All twelve tables have RLS, Data API roles lack schema usage, and runtime cannot insert the migration ledger. Supabase security advisors reported no issues. Automated unit checks cover rejecting transaction pooling, preserving strict TLS even with `sslmode=disable`, bounded hosted pools and schema injection rejection.

Run ordinary tests/smoke only with an expendable **local** `TEST_DATABASE_URL`. Those tests create/drop schemas/databases; do not point them at the hosted project. Hosted checks must use narrow probes and rolled-back writes as above. Local tests/CI do not replace the actual hosted evidence.

Rollback requires restoring the previous application env/connection deliberately; sam retained a protected local env backup. Preserve the hosted data, credentials and checked migration ledger; do not delete the project/schema, reset migrations or rotate passwords as a code rollback. No destructive local or hosted data removal occurred.
