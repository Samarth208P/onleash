# @onleash/api

Fastify API, PostgreSQL authorization state, durable research jobs and signed results. Configure the database, `LEASH_SIGNING_KEY` (or `LEASH_SIGNING_KEY_FILE`), `LEASH_SETUP_SECRET`, and the runtime/GitHub settings you use. The [root template](../../.env.example) lists the variables.

```sh
pnpm --filter @onleash/api db:migrate
pnpm --filter @onleash/api start
pnpm --filter @onleash/api worker
```

Use a separate migration credential and a restricted application credential. See [connected workflows](../../docs/connected-workflows.md).
