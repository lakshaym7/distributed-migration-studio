import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { fakeChecker, testAppDependencies } from './fakes.js';

describe('GET /health/ready', () => {
  it('returns 200 and ready:true when every dependency is healthy', async () => {
    const app = await buildApp(
      testAppDependencies({
        dependencyCheckers: [
          fakeChecker({ name: 'postgres', status: 'healthy', latencyMs: 2 }),
          fakeChecker({ name: 'redis', status: 'healthy', latencyMs: 1 }),
          fakeChecker({ name: 'nats', status: 'healthy', latencyMs: 3 }),
        ],
      }),
    );

    const response = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ready).toBe(true);
    expect(body.checks).toHaveLength(3);

    await app.close();
  });

  it('returns 503 and ready:false when any dependency is unhealthy', async () => {
    const app = await buildApp(
      testAppDependencies({
        dependencyCheckers: [
          fakeChecker({ name: 'postgres', status: 'healthy', latencyMs: 2 }),
          fakeChecker({
            name: 'redis',
            status: 'unhealthy',
            latencyMs: 5,
            message: 'Health check failed',
          }),
          fakeChecker({ name: 'nats', status: 'healthy', latencyMs: 3 }),
        ],
      }),
    );

    const response = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(response.statusCode).toBe(503);
    const body = response.json();
    expect(body.ready).toBe(false);
  });

  it('returns 503 and ready:false when a dependency is unavailable (e.g. timed out)', async () => {
    const app = await buildApp(
      testAppDependencies({
        dependencyCheckers: [
          fakeChecker({ name: 'postgres', status: 'healthy', latencyMs: 2 }),
          fakeChecker({ name: 'redis', status: 'healthy', latencyMs: 1 }),
          fakeChecker({
            name: 'nats',
            status: 'unavailable',
            latencyMs: null,
            message: 'Health check timed out',
          }),
        ],
      }),
    );

    const response = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(response.statusCode).toBe(503);
  });

  it('never leaks a raw error message from a failing checker', async () => {
    const app = await buildApp(
      testAppDependencies({
        dependencyCheckers: [
          fakeChecker({
            name: 'postgres',
            status: 'unhealthy',
            latencyMs: 4,
            message: 'Health check failed',
          }),
        ],
      }),
    );

    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    const body = response.json();

    expect(JSON.stringify(body)).not.toMatch(/password|ECONNREFUSED|stack/i);
  });
});
