# onleash Supabase operations

Owner: sam. CLI 3.5.0 is pinned in the root lockfile. The hosted project is recorded in `project.json`; secrets and `.temp` link state stay untracked. The application uses PostgreSQL directly in a private schema; no Supabase Data API/client key is required.

Run from root: `pnpm supabase:link`, `pnpm exec supabase config validate`, and `pnpm exec supabase db advisors --remote --type security --level warn --fail-on error`. Authentication is each operator's existing Supabase CLI login. `config.jsonc` is local CLI configuration; do not push its defaults into the hosted project. It disables the optional local Data API and Supabase migration/seed automation. No local Supabase stack is started.

`bootstrap.sql` creates the canonical private schema and backend NOLOGIN permission group. After an administrator runs the unchanged application SQL migration, `harden.sql` applies backend grants, protects the migration ledger and enables RLS. Per-service login passwords are generated/provisioned privately and are not in either file. The runtime role cannot migrate or change the ledger.

See [the setup/security/verification guide](../docs/supabase-setup.md) for exact privileged commands, TLS certificate provenance, environment variables, shared-versus-independent developer secrets, Vercel planning, limits and rollback. Never run `supabase db reset`/`db push` or destructive test suites against this hosted project. Existing application migrations remain the single checksummed source in `apps/api/migrations`.

After the project owner resets the `postgres` password in Supabase, run `pwsh -File supabase/sync-admin-password.ps1` locally. It prompts with hidden input, percent-encodes the password and updates only the protected user-directory migration environment/DPAPI backup. It does not reset the remote password or change the application's `leash_sam` credentials. Never pass a password in command arguments or chat.
