import type { Logger } from '@dms/observability';
import type { DependencyChecker } from './dependencies/types.js';

/** Everything a route needs, injected at app-build time so tests can supply fakes. */
export interface AppDependencies {
  logger: Logger;
  dependencyCheckers: DependencyChecker[];
  healthCheckTimeoutMs: number;
  startedAt: number;
}
