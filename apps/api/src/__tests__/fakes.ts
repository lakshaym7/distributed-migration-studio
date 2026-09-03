import type { DependencyStatus } from '@dms/shared-types';
import { createLogger } from '@dms/observability';
import { FakeModelProvider, ModelGateway } from '@dms/model-gateway';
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

export function testModelGateway(
  overrides: { providers?: ConstructorParameters<typeof ModelGateway>[0]['providers'] } = {},
): ModelGateway {
  return new ModelGateway({
    providers: overrides.providers ?? [new FakeModelProvider()],
    defaultProviderId: 'fake',
    logger: createLogger({ serviceName: 'api-test', level: 'silent' }),
  });
}

export function testAppDependencies(overrides: Partial<AppDependencies> = {}): AppDependencies {
  return {
    logger: createLogger({ serviceName: 'api-test', level: 'silent' }),
    dependencyCheckers: [],
    healthCheckTimeoutMs: 1000,
    startedAt: Date.now(),
    modelGateway: testModelGateway(),
    modelConfig: { provider: 'fake', model: 'fake' },
    ...overrides,
  };
}
