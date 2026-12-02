FROM node:20-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @demo/shared... --filter @demo/inventory-service build

FROM node:20-alpine AS runtime
WORKDIR /repo
ENV NODE_ENV=production
COPY --from=build /repo .
EXPOSE 4003
CMD ["node", "demo-system/services/inventory-service/dist/index.js"]
