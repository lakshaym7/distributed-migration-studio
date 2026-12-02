import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { testAppDependencies } from './fakes.js';

describe('GET /v1/users?customerId=', () => {
  it('requires the customerId query parameter', async () => {
    const app = await buildApp(testAppDependencies());
    const response = await app.inject({ method: 'GET', url: '/v1/users' });
    expect(response.statusCode).toBe(400);
    await app.close();
  });

  it('returns 404 for an unknown customerId (fake pool returns no rows)', async () => {
    const app = await buildApp(testAppDependencies());
    const response = await app.inject({
      method: 'GET',
      url: `/v1/users?customerId=${crypto.randomUUID()}`,
    });
    expect(response.statusCode).toBe(404);
    await app.close();
  });
});
