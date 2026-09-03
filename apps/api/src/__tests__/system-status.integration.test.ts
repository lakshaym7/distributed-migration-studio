/**
 * Integration test: requires real infrastructure (`pnpm infra:up`).
 * Not part of `pnpm test` — run explicitly via `pnpm test:integration`.
 */
import { describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import Redis from 'ioredis';
import { connect } from 'nats';
import { createLogger } from '@dms/observability';
import { FakeModelProvider, ModelGateway } from '@dms/model-gateway';
import { buildApp } from '../app.js';
import { createPostgresChecker } from '../dependencies/postgres.js';
import { createRedisChecker } from '../dependencies/redis.js';
import { createNatsChecker } from '../dependencies/nats.js';

const env = {
  POSTGRES_HOST: process.env.POSTGRES_HOST ?? 'localhost',
  POSTGRES_PORT: Number(process.env.POSTGRES_PORT ?? 5433),
  POSTGRES_DB: process.env.POSTGRES_DB ?? 'migration_studio',
  POSTGRES_USER: process.env.POSTGRES_USER ?? 'migration_studio',
  POSTGRES_PASSWORD: process.env.POSTGRES_PASSWORD ?? 'migration_studio_dev_password',
  REDIS_HOST: process.env.REDIS_HOST ?? 'localhost',
  REDIS_PORT: Number(process.env.REDIS_PORT ?? 6379),
  NATS_URL: process.env.NATS_URL ?? 'nats://localhost:4222',
};

describe('system status against real infrastructure', () => {
  it('reports every dependency healthy when docker compose infra is up', async () => {
    const logger = createLogger({ serviceName: 'api-integration-test', level: 'silent' });

    const pgPool = new Pool({
      host: env.POSTGRES_HOST,
      port: env.POSTGRES_PORT,
      database: env.POSTGRES_DB,
      user: env.POSTGRES_USER,
      password: env.POSTGRES_PASSWORD,
    });
    const redis = new Redis({
      host: env.REDIS_HOST,
      port: env.REDIS_PORT,
      maxRetriesPerRequest: 1,
    });
    const natsConnection = await connect({ servers: env.NATS_URL, timeout: 5000 });

    // This suite exercises infra (Postgres/Redis/NATS) integration, not
    // Ollama — the model gateway here is FakeModelProvider. Live Ollama
    // integration lives in packages/model-gateway (pnpm model:test:integration).
    const modelGateway = new ModelGateway({
      providers: [new FakeModelProvider()],
      defaultProviderId: 'fake',
      logger,
    });

    const app = await buildApp({
      logger,
      dependencyCheckers: [
        createPostgresChecker(pgPool, logger),
        createRedisChecker(redis, logger),
        createNatsChecker(natsConnection, logger),
      ],
      healthCheckTimeoutMs: 2000,
      startedAt: Date.now(),
      modelGateway,
      modelConfig: { provider: 'fake', model: 'fake' },
    });

    const response = await app.inject({ method: 'GET', url: '/api/v1/system/status' });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(body.status).toBe('healthy');
    expect(body.dependencies.every((dep: { status: string }) => dep.status === 'healthy')).toBe(
      true,
    );
    expect(body.model.status).toBe('healthy');

    await app.close();
    await Promise.allSettled([pgPool.end(), redis.quit(), natsConnection.close()]);
  });
});
