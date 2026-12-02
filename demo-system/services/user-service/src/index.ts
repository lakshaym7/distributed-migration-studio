import { tracingHandle } from './instrumentation.js';
import { Pool } from 'pg';
import { connect } from 'nats';
import type { NatsConnection } from 'nats';
import { loadDemoServiceEnv } from '@dms/config';
import { createLogger, createOtelTracer } from '@dms/observability';
import {
  DEMO_STREAM_NAME,
  DEMO_STREAM_SUBJECTS,
  connectWithRetry,
  ensureStream,
  startOutboxPublisher,
  subjectForEventType,
} from '@demo/shared';
import { buildApp } from './app.js';
import type { AppDependencies } from './types.js';

async function main(): Promise<void> {
  const env = loadDemoServiceEnv('user-service', 'USER_SERVICE', 4001);
  const logger = createLogger({ serviceName: 'user-service', level: env.logLevel });
  const tracer = createOtelTracer('user-service');
  const startedAt = Date.now();

  const pool = new Pool({
    host: env.db.host,
    port: env.db.port,
    database: env.db.database,
    user: env.db.user,
    password: env.db.password,
  });
  pool.on('error', (err) => logger.error({ err }, 'unexpected postgres pool error'));

  let natsConnection: NatsConnection | undefined;
  try {
    natsConnection = await connectWithRetry(
      () => connect({ servers: env.natsUrl, name: 'user-service', timeout: 5000 }),
      {
        onAttemptFailed: (err, attempt, attempts) =>
          logger.error({ err, attempt, attempts }, 'nats connect attempt failed'),
      },
    );
  } catch (error) {
    logger.error(
      { err: error },
      'failed to connect to NATS after retries; readiness will report it unavailable',
    );
  }

  let outboxHandle: { stop: () => Promise<void> } | undefined;
  if (natsConnection) {
    const jsm = await natsConnection.jetstreamManager();
    await ensureStream(jsm, { name: DEMO_STREAM_NAME, subjects: DEMO_STREAM_SUBJECTS });
    outboxHandle = startOutboxPublisher({
      pool,
      jetstream: natsConnection.jetstream(),
      subjectFor: subjectForEventType,
      producer: 'user-service',
      logger,
      tracer,
    });
  }

  const deps: AppDependencies = {
    logger,
    tracer,
    pool,
    natsConnection,
    healthCheckTimeoutMs: env.healthCheckTimeoutMs,
    startedAt,
  };

  const fastify = await buildApp(deps);

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down user-service');

    try {
      await fastify.close();
    } catch (err) {
      logger.error({ err }, 'error closing fastify');
    }

    if (outboxHandle) await outboxHandle.stop();

    await Promise.allSettled([
      pool.end(),
      natsConnection ? natsConnection.close() : Promise.resolve(),
      tracingHandle.shutdown(),
    ]);

    logger.info('user-service shutdown complete');
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  try {
    const address = await fastify.listen({ host: env.host, port: env.port });
    logger.info({ address }, 'user-service ready');
  } catch (error) {
    logger.error({ err: error }, 'failed to start user-service');
    process.exit(1);
  }
}

void main();
