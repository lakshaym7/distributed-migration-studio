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
  startConsumerLoop,
  subjectForEventType,
} from '@demo/shared';
import type { ConsumerLoopHandle } from '@demo/shared';
import { buildApp } from './app.js';
import { handleOrderOutcome } from './events/order-outcome-consumer.js';
import type { AppDependencies } from './types.js';

async function main(): Promise<void> {
  const env = loadDemoServiceEnv('notification-service', 'NOTIFICATION_SERVICE', 4005);
  const logger = createLogger({ serviceName: 'notification-service', level: env.logLevel });
  const tracer = createOtelTracer('notification-service');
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
      () => connect({ servers: env.natsUrl, name: 'notification-service', timeout: 5000 }),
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

  // notification-service publishes nothing further, so there is no outbox
  // publisher here — only inbound consumers.
  const consumerHandles: ConsumerLoopHandle[] = [];

  if (natsConnection) {
    const jsm = await natsConnection.jetstreamManager();
    await ensureStream(jsm, { name: DEMO_STREAM_NAME, subjects: DEMO_STREAM_SUBJECTS });

    consumerHandles.push(
      await startConsumerLoop({
        jetstream: natsConnection.jetstream(),
        jetstreamManager: jsm,
        streamName: DEMO_STREAM_NAME,
        durableName: 'notification-service-order-confirmed',
        filterSubject: subjectForEventType('OrderConfirmed'),
        consumerName: 'notification-service',
        inboxTableName: 'processed_events',
        pool,
        logger,
        tracer,
        handle: handleOrderOutcome,
      }),
    );

    consumerHandles.push(
      await startConsumerLoop({
        jetstream: natsConnection.jetstream(),
        jetstreamManager: jsm,
        streamName: DEMO_STREAM_NAME,
        durableName: 'notification-service-order-failed',
        filterSubject: subjectForEventType('OrderFailed'),
        consumerName: 'notification-service',
        inboxTableName: 'processed_events',
        pool,
        logger,
        tracer,
        handle: handleOrderOutcome,
      }),
    );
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
    logger.info({ signal }, 'shutting down notification-service');

    try {
      await fastify.close();
    } catch (err) {
      logger.error({ err }, 'error closing fastify');
    }

    await Promise.allSettled(consumerHandles.map((handle) => handle.stop()));

    await Promise.allSettled([
      pool.end(),
      natsConnection ? natsConnection.close() : Promise.resolve(),
      tracingHandle.shutdown(),
    ]);

    logger.info('notification-service shutdown complete');
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  try {
    const address = await fastify.listen({ host: env.host, port: env.port });
    logger.info({ address }, 'notification-service ready');
  } catch (error) {
    logger.error({ err: error }, 'failed to start notification-service');
    process.exit(1);
  }
}

void main();
