import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { fakePool, testAppDependencies } from './fakes.js';

describe('GET /health/live', () => {
  it('confirms the process is running without checking dependencies', async () => {
    const app = await buildApp(testAppDependencies());
    const response = await app.inject({ method: 'GET', url: '/health/live' });
    expect(response.statusCode).toBe(200);
    expect(response.json().status).toBe('ok');
    await app.close();
  });
});

describe('GET /health/ready', () => {
  it('returns 200 when postgres and nats are both healthy', async () => {
    const app = await buildApp(testAppDependencies());
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(200);
    expect(response.json().ready).toBe(true);
    await app.close();
  });

  it('returns 503 when postgres is unhealthy', async () => {
    const app = await buildApp(testAppDependencies({ pool: fakePool('unhealthy') }));
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(503);
    expect(response.json().ready).toBe(false);
    await app.close();
  });

  it('returns 503 when there is no NATS connection', async () => {
    const app = await buildApp(testAppDependencies({ natsConnection: undefined }));
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(503);
    await app.close();
  });
});
