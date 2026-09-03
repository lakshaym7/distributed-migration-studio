import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { testAppDependencies } from './fakes.js';

describe('GET /health/live', () => {
  it('confirms the process is running without checking any dependency', async () => {
    const app = await buildApp(testAppDependencies({ startedAt: Date.now() - 5_000 }));

    const response = await app.inject({ method: 'GET', url: '/health/live' });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toEqual({ status: 'ok', uptimeSeconds: expect.any(Number) });
    expect(body.uptimeSeconds).toBeGreaterThanOrEqual(0);

    await app.close();
  });

  it('never inspects dependencyCheckers, even when they would fail', async () => {
    const app = await buildApp(
      testAppDependencies({
        dependencyCheckers: [
          {
            name: 'postgres',
            check: () => {
              throw new Error('should never be called by liveness');
            },
          },
        ],
      }),
    );

    const response = await app.inject({ method: 'GET', url: '/health/live' });

    expect(response.statusCode).toBe(200);

    await app.close();
  });
});
