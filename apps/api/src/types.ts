import type { Logger } from '@dms/observability';
import type { ModelGateway } from '@dms/model-gateway';
import type { DependencyChecker } from './dependencies/types.js';

/** Which provider/model apps/api is configured to use — display-only, not a capability check. */
export interface ModelConfig {
  provider: string;
  model: string;
}

/** Everything a route needs, injected at app-build time so tests can supply fakes. */
export interface AppDependencies {
  logger: Logger;
  dependencyCheckers: DependencyChecker[];
  healthCheckTimeoutMs: number;
  startedAt: number;
  modelGateway: ModelGateway;
  modelConfig: ModelConfig;
}
