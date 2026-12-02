import { tracingHandle } from './instrumentation.js';
import { Pool } from 'pg';
import { connect } from 'nats';
import type { NatsConnection } from 'nats';
import { loadDemoServiceEnv } from '@dms/config';
import { createLogger, createOtelTracer } from '@dms/observability';
import {
  DEMO_STREAM_NAME,
  DEMO_STREAM_SUBJECTS,
  INVENTORY_OUTCOME_SUBJECTS,
  PAYMENT_OUTCOME_SUBJECTS,
  connectWithRetry,
  ensureStream,
  startConsumerLoop,
  startOutboxPublisher,
  subjectForEventType,
} from '@demo/shared';
import type { ConsumerLoopHandle } from '@demo/shared';
import { buildApp } from './app.js';
import { loadOrderServiceExtras } from './env.js';
import { createInventoryOutcomeHandler } from './events/inventory-outcome-consumer.js';
import { createPaymentOutcomeHandler } from './events/payment-outcome-consumer.js';
import type { AppDependencies } from './types.js';

async function main(): Promise<void> {
  const env = loadDemoServiceEnv('order-service', 'ORDER_SERVICE', 4002);
  const extras = loadOrderServiceExtras();
  const logger = createLogger({ serviceName: 'order-service', level: env.logLevel });
  const tracer = createOtelTracer('order-service');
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
      () => connect({ servers: env.natsUrl, name: 'order-service', timeout: 5000 }),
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
  const consumerHandles: ConsumerLoopHandle[] = [];

  if (natsConnection) {
    const jsm = await natsConnection.jetstreamManager();
    await ensureStream(jsm, { name: DEMO_STREAM_NAME, subjects: DEMO_STREAM_SUBJECTS });

    outboxHandle = startOutboxPublisher({
      pool,
      jetstream: natsConnection.jetstream(),
      subjectFor: subjectForEventType,
      producer: 'order-service',
      logger,
      tracer,
    });

    consumerHandles.push(
      await startConsumerLoop({
        jetstream: natsConnection.jetstream(),
        jetstreamManager: jsm,
        streamName: DEMO_STREAM_NAME,
        durableName: 'order-service-inventory-outcomes',
        filterSubject: INVENTORY_OUTCOME_SUBJECTS,
        consumerName: 'order-service',
        inboxTableName: 'processed_events',
        pool,
        logger,
        tracer,
        handle: createInventoryOutcomeHandler(logger),
      }),
    );

    consumerHandles.push(
      await startConsumerLoop({
        jetstream: natsConnection.jetstream(),
        jetstreamManager: jsm,
        streamName: DEMO_STREAM_NAME,
        durableName: 'order-service-payment-outcomes',
        filterSubject: PAYMENT_OUTCOME_SUBJECTS,
        consumerName: 'order-service',
        inboxTableName: 'processed_events',
        pool,
        logger,
        tracer,
        handle: createPaymentOutcomeHandler(logger),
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
    userServiceBaseUrl: extras.USER_SERVICE_BASE_URL,
    userServiceTimeoutMs: extras.USER_SERVICE_TIMEOUT_MS,
  };

  const fastify = await buildApp(deps);

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down order-service');

    try {
      await fastify.close();
    } catch (err) {
      logger.error({ err }, 'error closing fastify');
    }

    await Promise.allSettled(consumerHandles.map((handle) => handle.stop()));
    if (outboxHandle) await outboxHandle.stop();

    await Promise.allSettled([
      pool.end(),
      natsConnection ? natsConnection.close() : Promise.resolve(),
      tracingHandle.shutdown(),
    ]);

    logger.info('order-service shutdown complete');
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  try {
    const address = await fastify.listen({ host: env.host, port: env.port });
    logger.info({ address }, 'order-service ready');
  } catch (error) {
    logger.error({ err: error }, 'failed to start order-service');
    process.exit(1);
  }
}

void main();
