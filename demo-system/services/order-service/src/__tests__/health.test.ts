import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { fakePool, testAppDependencies } from './fakes.js';

describe('GET /health/live', () => {
  it('confirms the process is running without checking dependencies', async () => {
    const app = await buildApp(testAppDependencies());
    const response = await app.inject({ method: 'GET', url: '/health/live' });
    expect(response.statusCode).toBe(200);
    await app.close();
  });
});

describe('GET /health/ready', () => {
  it('returns 200 when postgres and nats are both healthy', async () => {
    const app = await buildApp(testAppDependencies());
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(200);
    await app.close();
  });

  it('returns 503 when postgres is unhealthy', async () => {
    const app = await buildApp(testAppDependencies({ pool: fakePool('unhealthy') }));
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(503);
    await app.close();
  });
});

describe('POST /v1/orders — request-shape validation (no DB needed)', () => {
  it('rejects a request missing the Idempotency-Key header', async () => {
    const app = await buildApp(testAppDependencies());
    const response = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      payload: { customerId: crypto.randomUUID(), items: [{ sku: 'SKU-001', quantity: 1 }] },
    });
    expect(response.statusCode).toBe(400);
    await app.close();
  });

  it('rejects a request with an invalid body', async () => {
    const app = await buildApp(testAppDependencies());
    const response = await app.inject({
      method: 'POST',
      url: '/v1/orders',
      headers: { 'idempotency-key': 'k1' },
      payload: { customerId: 'not-a-uuid', items: [] },
    });
    expect(response.statusCode).toBe(400);
    await app.close();
  });
});

describe('GET /v1/orders/:orderId', () => {
  it('returns 404 for an unknown order', async () => {
    const app = await buildApp(testAppDependencies());
    const response = await app.inject({ method: 'GET', url: `/v1/orders/${crypto.randomUUID()}` });
    expect(response.statusCode).toBe(404);
    await app.close();
  });
});
