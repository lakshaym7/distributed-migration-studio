import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { Redis } from 'ioredis';
import { connect } from 'nats';
import { config as loadDotenv } from 'dotenv';
import { loadWorkerEnv } from '@dms/config';
import { createLogger } from '@dms/observability';
import { createShutdownHandler } from './shutdown.js';

// See apps/api/src/index.ts for why this is loaded explicitly.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../../.env') });

const NATS_CONNECT_TIMEOUT_MS = 5000;

async function main(): Promise<void> {
  const env = loadWorkerEnv();
  const logger = createLogger({ serviceName: 'worker', level: env.LOG_LEVEL });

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
    retryStrategy: (times) => Math.min(times * 500, 10_000),
  });
  redis.on('error', (err) => logger.error({ err }, 'unexpected redis client error'));

  try {
    await pgPool.query('SELECT 1');
    await redis.ping();
    const natsConnection = await connect({
      servers: env.NATS_URL,
      name: 'dms-worker',
      timeout: NATS_CONNECT_TIMEOUT_MS,
    });

    logger.info(
      { postgres: 'connected', redis: 'connected', nats: 'connected' },
      'worker connected to all dependencies and is ready',
    );

    const shutdown = createShutdownHandler(
      [
        { name: 'nats', close: () => natsConnection.close() },
        { name: 'redis', close: async () => void (await redis.quit()) },
        { name: 'postgres', close: () => pgPool.end() },
      ],
      logger,
    );

    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    process.on('SIGINT', () => void shutdown('SIGINT'));
  } catch (error) {
    logger.error({ err: error }, 'worker failed to connect to required dependencies at startup');
    process.exit(1);
  }
}

void main();
