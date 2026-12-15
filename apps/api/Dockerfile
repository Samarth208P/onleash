FROM node:22-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install --global pnpm@11.9.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api ./apps/api
COPY packages ./packages
COPY patches ./patches
COPY scripts/environment.mjs scripts/with-env.mjs ./scripts/
RUN pnpm install --frozen-lockfile --filter @onleash/api... && pnpm --filter @onleash/api... -r build
ENV NODE_ENV=production
USER node
CMD ["node", "scripts/with-env.mjs", "worker", "node", "apps/api/dist/worker-main.js"]
