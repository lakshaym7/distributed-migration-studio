import { defineConfig } from 'vitest/config';

// Requires real Postgres + NATS (`pnpm demo:infra:up` + `pnpm demo:migrate`).
// Never part of `pnpm test`; run via `pnpm demo:test:integration`.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.integration.test.ts'],
    testTimeout: 20_000,
  },
});
