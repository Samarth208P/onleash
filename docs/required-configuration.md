# Configuration

Use one ignored root `.env`, based on `.env.example`. Scope filtering in `scripts/environment.mjs` passes only the variables each service needs.

- API: `DATABASE_URL`, `DATABASE_SCHEMA`, `LEASH_SIGNING_KEY` or `LEASH_SIGNING_KEY_FILE`, `LEASH_SETUP_SECRET`, `PUBLIC_API_URL`.
- Managed research: `LEASH_RUNTIME_URL`, `LEASH_RUNTIME_SECRET`, `LEASH_AGENT_SEED`.
- GitHub App: `GITHUB_APP_ID`, private key source, slug, OAuth client credentials, and `LEASH_GITHUB_STATE_SECRET` as applicable.
- Portal: API/web origins, organization credential, event ID, and its own database URL for webhook decisions.

Keep signing keys and database credentials server-side. See the package READMEs and [deployment guide](vercel-deployment.md).
