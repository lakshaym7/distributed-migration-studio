import { defineConfig } from 'vitest/config';

// Requires the full demo system running against real infrastructure: all 5
// services reachable on their configured ports, with migrated + seeded
// databases (`pnpm demo:infra:up` or `pnpm demo:dev`, then `pnpm demo:migrate`
// and `pnpm demo:seed`). Never part of `pnpm test`; run via `pnpm demo:test:e2e`.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/e2e/**/*.e2e.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
