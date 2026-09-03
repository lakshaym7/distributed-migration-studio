import { describe, expect, it } from 'vitest';
import { systemStatusResponseSchema } from '@dms/shared-types';
import { buildApp } from '../app.js';
import { fakeChecker, testAppDependencies } from './fakes.js';

describe('GET /api/v1/system/status', () => {
  it('returns a response matching the shared SystemStatusResponse schema', async () => {
    const app = await buildApp(
      testAppDependencies({
        dependencyCheckers: [
          fakeChecker({ name: 'postgres', status: 'healthy', latencyMs: 2.5 }),
          fakeChecker({ name: 'redis', status: 'healthy', latencyMs: 1.1 }),
          fakeChecker({ name: 'nats', status: 'healthy', latencyMs: 0.8 }),
        ],
      }),
    );

    const response = await app.inject({ method: 'GET', url: '/api/v1/system/status' });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(() => systemStatusResponseSchema.parse(body)).not.toThrow();
    expect(body.status).toBe('healthy');
    expect(body.dependencies).toHaveLength(3);

    await app.close();
  });

  it('reports degraded when some, but not all, dependencies are unhealthy', async () => {
    const app = await buildApp(
      testAppDependencies({
        dependencyCheckers: [
          fakeChecker({ name: 'postgres', status: 'healthy', latencyMs: 2 }),
          fakeChecker({ name: 'redis', status: 'unhealthy', latencyMs: 5 }),
          fakeChecker({ name: 'nats', status: 'healthy', latencyMs: 1 }),
        ],
      }),
    );

    const response = await app.inject({ method: 'GET', url: '/api/v1/system/status' });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(body.status).toBe('degraded');
  });

  it('reports unhealthy when every dependency is unavailable', async () => {
    const app = await buildApp(
      testAppDependencies({
        dependencyCheckers: [
          fakeChecker({ name: 'postgres', status: 'unavailable', latencyMs: null }),
          fakeChecker({ name: 'redis', status: 'unavailable', latencyMs: null }),
          fakeChecker({ name: 'nats', status: 'unavailable', latencyMs: null }),
        ],
      }),
    );

    const response = await app.inject({ method: 'GET', url: '/api/v1/system/status' });
    const body = response.json();

    expect(body.status).toBe('unhealthy');
  });

  it('includes a valid ISO checkedAt timestamp', async () => {
    const app = await buildApp(
      testAppDependencies({
        dependencyCheckers: [fakeChecker({ name: 'postgres', status: 'healthy', latencyMs: 1 })],
      }),
    );

    const response = await app.inject({ method: 'GET', url: '/api/v1/system/status' });
    const body = response.json();

    expect(() => new Date(body.checkedAt).toISOString()).not.toThrow();
  });
});
