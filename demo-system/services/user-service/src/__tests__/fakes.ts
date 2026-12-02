import type { Pool } from 'pg';
import { createLogger, createNoopTracer } from '@dms/observability';
import type { AppDependencies } from '../types.js';

/**
 * Minimal fake satisfying only the `pool.query()`/`pool.connect()` shape
 * health checks and route tests use — cast through `unknown` rather than
 * implementing the full `pg.Pool` surface, since only these two methods are
 * ever called in this milestone's route/health-check code paths.
 */
export function fakePool(behavior: 'healthy' | 'unhealthy' = 'healthy'): Pool {
  return {
    query: async () => {
      if (behavior === 'unhealthy') throw new Error('connection refused');
      return { rows: [], rowCount: 0 };
    },
    connect: async () => fakeClient(),
  } as unknown as Pool;
}

export function fakeClient() {
  return {
    query: async () => ({ rows: [], rowCount: 0 }),
    release: () => {},
  };
}

export function testAppDependencies(overrides: Partial<AppDependencies> = {}): AppDependencies {
  return {
    logger: createLogger({ serviceName: 'user-service-test', level: 'silent' }),
    tracer: createNoopTracer(),
    pool: fakePool(),
    natsConnection: { rtt: async () => 1 } as unknown as AppDependencies['natsConnection'],
    healthCheckTimeoutMs: 1000,
    startedAt: Date.now(),
    ...overrides,
  };
}
