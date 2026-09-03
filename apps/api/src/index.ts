import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { Redis } from 'ioredis';
import { connect, type NatsConnection } from 'nats';
import { config as loadDotenv } from 'dotenv';
import { loadApiEnv } from '@dms/config';
import { createLogger } from '@dms/observability';
import type { Logger } from '@dms/observability';
import { FakeModelProvider, ModelGateway, OllamaProvider } from '@dms/model-gateway';
import { buildApp } from './app.js';
import { createPostgresChecker } from './dependencies/postgres.js';
import { createRedisChecker } from './dependencies/redis.js';
import { createNatsChecker } from './dependencies/nats.js';
import type { DependencyChecker } from './dependencies/types.js';

// This app shares a single .env file at the repo root (see .env.example)
// instead of duplicating one per app. Node does not load .env files on its
// own, so this loads it explicitly before any env-dependent code runs.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../../.env') });

const NATS_CONNECT_TIMEOUT_MS = 5000;

async function connectNats(url: string, logger: Logger): Promise<NatsConnection | undefined> {
  try {
    return await connect({ servers: url, name: 'dms-api', timeout: NATS_CONNECT_TIMEOUT_MS });
  } catch (error) {
    logger.error(
      { err: error },
      'failed to connect to NATS at startup; readiness will report it unavailable',
    );
    return undefined;
  }
}

/** A checker used only when the initial NATS connection could not be established. */
function unavailableNatsChecker(): DependencyChecker {
  return {
    name: 'nats',
    async check() {
      return {
        name: 'nats',
        status: 'unavailable',
        latencyMs: null,
        message: 'No NATS connection established',
      };
    },
  };
}

async function main(): Promise<void> {
  const env = loadApiEnv();
  const logger = createLogger({ serviceName: 'api', level: env.LOG_LEVEL });
  const startedAt = Date.now();

  const pgPool = new Pool({
    host: env.POSTGRES_HOST,
    port: env.POSTGRES_PORT,
    database: env.POSTGRES_DB,
    user: env.POSTGRES_USER,
    password: env.POSTGRES_PASSWORD,
  });
  pgPool.on('error', (err) => logger.error({ err }, 'unexpected postgres pool error'));

  const redis = new Redis({
    host: env.REDIS_HOST,
    port: env.REDIS_PORT,
    password: env.REDIS_PASSWORD,
    maxRetriesPerRequest: 1,
    lazyConnect: false,
    // Cap reconnect backoff so a prolonged Redis outage logs occasionally,
    // not on every retry (ioredis's default backoff tops out at 2s).
    retryStrategy: (times) => Math.min(times * 500, 10_000),
  });
  let lastLoggedRedisError = 0;
  redis.on('error', (err) => {
    const now = Date.now();
    if (now - lastLoggedRedisError > 10_000) {
      lastLoggedRedisError = now;
      logger.error({ err }, 'unexpected redis client error');
    }
  });

  const natsConnection = await connectNats(env.NATS_URL, logger);

  const dependencyCheckers: DependencyChecker[] = [
    createPostgresChecker(pgPool, logger),
    createRedisChecker(redis, logger),
    natsConnection ? createNatsChecker(natsConnection, logger) : unavailableNatsChecker(),
  ];

  // Both providers are always registered — 'fake' is free, so registering
  // it alongside 'ollama' is not an auto-fallback-to-paid concern; which
  // one is actually used is controlled entirely by MODEL_PROVIDER.
  const modelGateway = new ModelGateway({
    providers: [
      new OllamaProvider({
        baseUrl: env.OLLAMA_BASE_URL,
        model: env.OLLAMA_MODEL,
        timeoutMs: env.MODEL_TIMEOUT_MS,
        availabilityTimeoutMs: env.HEALTH_CHECK_TIMEOUT_MS,
      }),
      new FakeModelProvider(),
    ],
    defaultProviderId: env.MODEL_PROVIDER,
    logger: logger.withCorrelation({ operation: 'model-gateway' }),
  });

  const fastify = await buildApp({
    logger,
    dependencyCheckers,
    healthCheckTimeoutMs: env.HEALTH_CHECK_TIMEOUT_MS,
    startedAt,
    modelGateway,
    modelConfig: {
      provider: env.MODEL_PROVIDER,
      model: env.MODEL_PROVIDER === 'ollama' ? env.OLLAMA_MODEL : 'fake',
    },
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down api');

    try {
      await fastify.close();
    } catch (err) {
      logger.error({ err }, 'error while closing fastify');
    }

    await Promise.allSettled([
      pgPool.end(),
      redis.quit(),
      natsConnection ? natsConnection.close() : Promise.resolve(),
    ]);

    logger.info('api shutdown complete');
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  try {
    const address = await fastify.listen({ host: env.API_HOST, port: env.API_PORT });
    logger.info({ address }, 'api ready');
  } catch (error) {
    logger.error({ err: error }, 'failed to start api');
    process.exit(1);
  }
}

void main();
