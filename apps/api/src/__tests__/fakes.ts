import type { DependencyStatus } from '@dms/shared-types';
import { createLogger } from '@dms/observability';
import type { DependencyChecker } from '../dependencies/types.js';
import type { AppDependencies } from '../types.js';

/** A DependencyChecker that always resolves to a fixed, caller-provided status — no timing, no network. */
export function fakeChecker(result: DependencyStatus): DependencyChecker {
  return {
    name: result.name,
    async check() {
      return result;
    },
  };
}

export function testAppDependencies(overrides: Partial<AppDependencies> = {}): AppDependencies {
  return {
    logger: createLogger({ serviceName: 'api-test', level: 'silent' }),
    dependencyCheckers: [],
    healthCheckTimeoutMs: 1000,
    startedAt: Date.now(),
    ...overrides,
  };
}
