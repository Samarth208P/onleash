FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install --global pnpm@11.9.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api ./apps/api
COPY packages ./packages
COPY patches ./patches
COPY scripts/environment.mjs scripts/with-env.mjs ./scripts/
RUN pnpm install --frozen-lockfile --filter @leash/api... && pnpm --filter @leash/api... -r build
ENV NODE_ENV=production
USER node
CMD ["node", "scripts/with-env.mjs", "worker", "node", "apps/api/dist/worker-main.js"]
