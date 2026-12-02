import type { Pool } from 'pg';
import { createLogger, createNoopTracer } from '@dms/observability';
import type { AppDependencies } from '../types.js';

export function fakePool(behavior: 'healthy' | 'unhealthy' = 'healthy'): Pool {
  return {
    query: async () => {
      if (behavior === 'unhealthy') throw new Error('connection refused');
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;
}

export function testAppDependencies(overrides: Partial<AppDependencies> = {}): AppDependencies {
  return {
    logger: createLogger({ serviceName: 'order-service-test', level: 'silent' }),
    tracer: createNoopTracer(),
    pool: fakePool(),
    natsConnection: { rtt: async () => 1 } as unknown as AppDependencies['natsConnection'],
    healthCheckTimeoutMs: 1000,
    startedAt: Date.now(),
    userServiceBaseUrl: 'http://localhost:4001',
    userServiceTimeoutMs: 2000,
    ...overrides,
  };
}
