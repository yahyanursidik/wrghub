FROM node:24-bookworm-slim AS base
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global --no-audit --no-fund "$(node -p 'require("./package.json").packageManager')" \
    && pnpm install --frozen-lockfile

COPY astro.config.mjs prisma.config.ts tsconfig.json ./
COPY prisma ./prisma
COPY public ./public
COPY src ./src
ARG WARGAHUB_PUBLIC_URL
ENV ASTRO_TELEMETRY_DISABLED=1
RUN pnpm build

FROM builder AS production-dependencies
RUN pnpm install --prod --offline --frozen-lockfile

FROM base AS runner
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4321
RUN mkdir /app/data && chown node:node /app /app/data

COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY package.json prod-server.mjs ./

USER node
EXPOSE 4321
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["node", "--eval", "fetch('http://127.0.0.1:' + process.env.PORT + '/api/health').then(res => process.exit(res.ok ? 0 : 1), () => process.exit(1))"]

CMD ["node", "prod-server.mjs"]
