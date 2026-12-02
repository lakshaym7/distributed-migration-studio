FROM node:20-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @demo/shared... --filter @demo/notification-service build

FROM node:20-alpine AS runtime
WORKDIR /repo
ENV NODE_ENV=production
COPY --from=build /repo .
EXPOSE 4005
CMD ["node", "demo-system/services/notification-service/dist/index.js"]
