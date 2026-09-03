import { defineConfig } from 'vitest/config';

// Runs only against real infrastructure (docker compose up). Never part of
// the default `pnpm test` run.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.integration.test.ts'],
    testTimeout: 15_000,
  },
});
