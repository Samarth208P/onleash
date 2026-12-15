# Local setup

Use Node 22.16+ and pnpm 11.9.0. Copy `.env.example` to the ignored root `.env` and configure a local PostgreSQL database. Do not point tests at hosted data.

```sh
pnpm install --frozen-lockfile
pnpm db:up
pnpm --filter @onleash/api db:migrate
pnpm build
pnpm check
pnpm test
```

The web app uses port 3000, the sample portal 3001, and the API 3002 by default. Start them with `pnpm dev`. Run the worker independently for durable jobs.
