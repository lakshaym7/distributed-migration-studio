# Build context is the repo root (pnpm workspace + shared tsc config span
# the whole tree) — see docker-compose.yml's `demo` profile.
FROM node:20-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @demo/shared... --filter @demo/user-service build

FROM node:20-alpine AS runtime
WORKDIR /repo
ENV NODE_ENV=production
COPY --from=build /repo .
EXPOSE 4001
CMD ["node", "demo-system/services/user-service/dist/index.js"]
