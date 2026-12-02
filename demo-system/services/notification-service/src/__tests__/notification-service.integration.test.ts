/**
 * Requires real Postgres (migrated) + NATS: `pnpm demo:infra:up && pnpm demo:migrate`.
 * Not part of `pnpm test` — run via `pnpm demo:test:integration`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { connect } from 'nats';
import type { NatsConnection } from 'nats';
import { createLogger, createNoopTracer } from '@dms/observability';
import { loadDemoServiceEnv } from '@dms/config';
import {
  DEMO_STREAM_NAME,
  DEMO_STREAM_SUBJECTS,
  buildEnvelope,
  encodeEnvelope,
  ensureStream,
  startConsumerLoop,
  subjectForEventType,
  withIdempotentConsumption,
} from '@demo/shared';
import type { ConsumerLoopHandle } from '@demo/shared';
import { handleOrderOutcome } from '../events/order-outcome-consumer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../../../../.env') });

const env = loadDemoServiceEnv('notification-service', 'NOTIFICATION_SERVICE', 4005);
const logger = createLogger({
  serviceName: 'notification-service-integration-test',
  level: 'silent',
});

let pool: Pool;
let natsConnection: NatsConnection;
let consumerHandle: ConsumerLoopHandle;

beforeAll(async () => {
  pool = new Pool({
    host: env.db.host,
    port: env.db.port,
    database: env.db.database,
    user: env.db.user,
    password: env.db.password,
  });
  natsConnection = await connect({ servers: env.natsUrl, timeout: 5000 });
  const jsm = await natsConnection.jetstreamManager();
  await ensureStream(jsm, { name: DEMO_STREAM_NAME, subjects: DEMO_STREAM_SUBJECTS });

  consumerHandle = await startConsumerLoop({
    jetstream: natsConnection.jetstream(),
    jetstreamManager: jsm,
    streamName: DEMO_STREAM_NAME,
    durableName: 'notification-service-order-confirmed-test',
    filterSubject: subjectForEventType('OrderConfirmed'),
    consumerName: 'notification-service-test',
    inboxTableName: 'processed_events',
    pool,
    logger,
    tracer: createNoopTracer(),
    handle: handleOrderOutcome,
  });
});

afterAll(async () => {
  await consumerHandle.stop();
  await Promise.allSettled([pool.end(), natsConnection.close()]);
});

async function waitFor(check: () => Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('waitFor timed out');
}

describe('notification-service consumer against real infrastructure', () => {
  it('records one notification for OrderConfirmed.v1 (via real NATS delivery)', async () => {
    const orderId = crypto.randomUUID();
    const customerId = crypto.randomUUID();
    const envelope = buildEnvelope({
      eventId: crypto.randomUUID(),
      eventType: 'OrderConfirmed',
      eventVersion: 1,
      aggregateId: orderId,
      correlationId: crypto.randomUUID(),
      producer: 'order-service',
      payload: { orderId, customerId },
    });

    await natsConnection
      .jetstream()
      .publish(subjectForEventType('OrderConfirmed'), encodeEnvelope(envelope), {
        msgID: envelope.eventId,
      });

    await waitFor(async () => {
      const row = await pool.query('SELECT 1 FROM notifications WHERE order_id = $1', [orderId]);
      return (row.rowCount ?? 0) > 0;
    });

    const rows = await pool.query('SELECT kind FROM notifications WHERE order_id = $1', [orderId]);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].kind).toBe('ORDER_CONFIRMED');
  });

  it('duplicate delivery of the same terminal event does not create a second notification (inbox dedup)', async () => {
    const orderId = crypto.randomUUID();
    const customerId = crypto.randomUUID();
    const eventId = crypto.randomUUID();
    const envelope = buildEnvelope({
      eventId,
      eventType: 'OrderConfirmed',
      eventVersion: 1,
      aggregateId: orderId,
      correlationId: crypto.randomUUID(),
      producer: 'order-service',
      payload: { orderId, customerId },
    });

    async function processOnce(): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await withIdempotentConsumption(
          client,
          'processed_events',
          'notification-service-test',
          eventId,
          'OrderConfirmed',
          () => handleOrderOutcome(envelope, client),
        );
        await client.query('COMMIT');
      } finally {
        client.release();
      }
    }

    await processOnce();
    await processOnce();

    const rows = await pool.query(
      'SELECT count(*)::int AS count FROM notifications WHERE order_id = $1',
      [orderId],
    );
    expect(rows.rows[0].count).toBe(1);
  });
});
