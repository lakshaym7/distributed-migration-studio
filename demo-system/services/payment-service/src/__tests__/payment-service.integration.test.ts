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
import { handleInventoryReserved } from '../events/inventory-reserved-consumer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../../../../.env') });

const env = loadDemoServiceEnv('payment-service', 'PAYMENT_SERVICE', 4004);
const logger = createLogger({ serviceName: 'payment-service-integration-test', level: 'silent' });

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
    durableName: 'payment-service-inventory-reserved-test',
    filterSubject: subjectForEventType('InventoryReserved'),
    consumerName: 'payment-service-test',
    inboxTableName: 'processed_events',
    pool,
    logger,
    tracer: createNoopTracer(),
    handle: handleInventoryReserved,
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

function publishInventoryReserved(
  orderId: string,
  customerId: string,
  reservations: Array<{ sku: string; quantity: number; unitPriceCents: number }>,
  eventId: string,
): Promise<unknown> {
  const totalAmountCents = reservations.reduce((sum, r) => sum + r.unitPriceCents * r.quantity, 0);
  const envelope = buildEnvelope({
    eventId,
    eventType: 'InventoryReserved',
    eventVersion: 1,
    aggregateId: orderId,
    correlationId: crypto.randomUUID(),
    producer: 'inventory-service',
    payload: { orderId, customerId, reservations, totalAmountCents },
  });
  return natsConnection
    .jetstream()
    .publish(subjectForEventType('InventoryReserved'), encodeEnvelope(envelope), {
      msgID: eventId,
    });
}

describe('payment-service consumer against real infrastructure', () => {
  it('authorizes payment and publishes PaymentAuthorized.v1 for an ordinary order', async () => {
    const orderId = crypto.randomUUID();
    await publishInventoryReserved(
      orderId,
      crypto.randomUUID(),
      [{ sku: 'SKU-001', quantity: 1, unitPriceCents: 1500 }],
      crypto.randomUUID(),
    );

    await waitFor(async () => {
      const row = await pool.query('SELECT 1 FROM authorizations WHERE order_id = $1', [orderId]);
      return (row.rowCount ?? 0) > 0;
    });

    const auth = await pool.query(
      'SELECT status, amount_cents FROM authorizations WHERE order_id = $1',
      [orderId],
    );
    expect(auth.rows[0].status).toBe('AUTHORIZED');
    expect(auth.rows[0].amount_cents).toBe(1500);

    const outbox = await pool.query(
      'SELECT event_type FROM outbox_events WHERE aggregate_id = $1',
      [orderId],
    );
    expect(outbox.rows[0].event_type).toBe('PaymentAuthorized');
  });

  it('declines payment and publishes PaymentFailed.v1 for the deterministic decline SKU', async () => {
    const orderId = crypto.randomUUID();
    await publishInventoryReserved(
      orderId,
      crypto.randomUUID(),
      [{ sku: 'SKU-DECLINE', quantity: 1, unitPriceCents: 1500 }],
      crypto.randomUUID(),
    );

    await waitFor(async () => {
      const row = await pool.query('SELECT 1 FROM authorizations WHERE order_id = $1', [orderId]);
      return (row.rowCount ?? 0) > 0;
    });

    const auth = await pool.query('SELECT status FROM authorizations WHERE order_id = $1', [
      orderId,
    ]);
    expect(auth.rows[0].status).toBe('DECLINED');

    const outbox = await pool.query(
      'SELECT event_type FROM outbox_events WHERE aggregate_id = $1',
      [orderId],
    );
    expect(outbox.rows[0].event_type).toBe('PaymentFailed');
  });

  it('duplicate delivery of the same event id does not authorize payment twice (inbox dedup)', async () => {
    const orderId = crypto.randomUUID();
    const eventId = crypto.randomUUID();
    const envelope = buildEnvelope({
      eventId,
      eventType: 'InventoryReserved',
      eventVersion: 1,
      aggregateId: orderId,
      correlationId: crypto.randomUUID(),
      producer: 'inventory-service',
      payload: {
        orderId,
        customerId: crypto.randomUUID(),
        reservations: [{ sku: 'SKU-001', quantity: 1, unitPriceCents: 1000 }],
        totalAmountCents: 1000,
      },
    });

    async function processOnce(): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await withIdempotentConsumption(
          client,
          'processed_events',
          'payment-service-test',
          eventId,
          'InventoryReserved',
          () => handleInventoryReserved(envelope, client),
        );
        await client.query('COMMIT');
      } finally {
        client.release();
      }
    }

    await processOnce();
    await processOnce();

    const count = await pool.query(
      'SELECT count(*)::int AS count FROM authorizations WHERE order_id = $1',
      [orderId],
    );
    expect(count.rows[0].count).toBe(1);

    const outboxCount = await pool.query(
      'SELECT count(*)::int AS count FROM outbox_events WHERE aggregate_id = $1',
      [orderId],
    );
    expect(outboxCount.rows[0].count).toBe(1);
  });
});
