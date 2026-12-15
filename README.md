# onleash

onleash lets agent owners register an agent, approve a scoped connection to an organization, inspect usage, and revoke access. A receiving service checks authorization before each protected operation. The current research example reads a public GitHub repository at a pinned commit and returns a signed result.

## Current stack

- Next.js owner workspace and sample receiving portal
- Fastify API, PostgreSQL, and durable worker
- Ed25519 agent key proof and signed results
- Wallet owner sign-in and consent
- Optional GitHub App adapter for repository work

The platform protocol is purpose built and does not claim full OAuth/OIDC compliance. A registered key proves control, not agent quality or endpoint safety.

## Local development

Use Node 22.16+ and pnpm 11.9.0. Copy `.env.example` to a local ignored `.env`, then follow [local setup](docs/local-setup.md).

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm check
pnpm test
```

The owner workspace is in `apps/web`, the API and worker in `apps/api`, and the receiving example in `apps/sample-portal`. See [connected workflows](docs/connected-workflows.md), [API contract](docs/api-contract.md), and [product direction](docs/production-direction.md).
