import { defineConfig } from 'vitest/config';

// Live-Ollama tests only. Never part of `pnpm test`; run explicitly via
// `pnpm model:test:integration`, which is invoked with `pnpm --filter`
// directly (not `turbo run`), so Turborepo never caches these results.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.integration.test.ts', 'src/**/*.evaluation.test.ts'],
    testTimeout: 60_000,
  },
});
