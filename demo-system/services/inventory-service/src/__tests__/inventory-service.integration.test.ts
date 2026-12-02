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
import { handleOrderCreated } from '../events/order-created-consumer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../../../../.env') });

const env = loadDemoServiceEnv('inventory-service', 'INVENTORY_SERVICE', 4003);
const logger = createLogger({ serviceName: 'inventory-service-integration-test', level: 'silent' });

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
    durableName: 'inventory-service-order-created-test',
    filterSubject: subjectForEventType('OrderCreated'),
    consumerName: 'inventory-service-test',
    inboxTableName: 'processed_events',
    pool,
    logger,
    tracer: createNoopTracer(),
    handle: handleOrderCreated,
  });
});

afterAll(async () => {
  await consumerHandle.stop();
  await Promise.allSettled([pool.end(), natsConnection.close()]);
});

async function seedProduct(sku: string, quantity: number, priceCents: number): Promise<void> {
  await pool.query(
    `INSERT INTO products (sku, available_quantity, unit_price_cents) VALUES ($1, $2, $3)
     ON CONFLICT (sku) DO UPDATE SET available_quantity = $2, unit_price_cents = $3`,
    [sku, quantity, priceCents],
  );
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('waitFor timed out');
}

function publishOrderCreated(
  orderId: string,
  customerId: string,
  items: Array<{ sku: string; quantity: number }>,
  eventId: string,
): Promise<unknown> {
  const envelope = buildEnvelope({
    eventId,
    eventType: 'OrderCreated',
    eventVersion: 1,
    aggregateId: orderId,
    correlationId: crypto.randomUUID(),
    producer: 'order-service',
    payload: { orderId, customerId, items, idempotencyKey: `test-${eventId}` },
  });
  return natsConnection
    .jetstream()
    .publish(subjectForEventType('OrderCreated'), encodeEnvelope(envelope), { msgID: eventId });
}

describe('inventory-service consumer against real infrastructure', () => {
  it('reserves stock and publishes InventoryReserved.v1 on success (via real NATS delivery)', async () => {
    const sku = `SKU-TEST-${crypto.randomUUID()}`;
    await seedProduct(sku, 10, 500);
    const orderId = crypto.randomUUID();

    await publishOrderCreated(
      orderId,
      crypto.randomUUID(),
      [{ sku, quantity: 3 }],
      crypto.randomUUID(),
    );

    await waitFor(async () => {
      const row = await pool.query('SELECT available_quantity FROM products WHERE sku = $1', [sku]);
      return row.rows[0]?.available_quantity === 7;
    });

    const outbox = await pool.query(
      'SELECT event_type, payload FROM outbox_events WHERE aggregate_id = $1',
      [orderId],
    );
    expect(outbox.rows[0].event_type).toBe('InventoryReserved');
  });

  it('publishes InventoryReservationFailed.v1 when stock is insufficient, and leaves stock unchanged', async () => {
    const sku = `SKU-LOW-${crypto.randomUUID()}`;
    await seedProduct(sku, 1, 500);
    const orderId = crypto.randomUUID();

    await publishOrderCreated(
      orderId,
      crypto.randomUUID(),
      [{ sku, quantity: 5 }],
      crypto.randomUUID(),
    );

    await waitFor(async () => {
      const row = await pool.query('SELECT 1 FROM outbox_events WHERE aggregate_id = $1', [
        orderId,
      ]);
      return (row.rowCount ?? 0) > 0;
    });

    const outbox = await pool.query(
      'SELECT event_type, payload FROM outbox_events WHERE aggregate_id = $1',
      [orderId],
    );
    expect(outbox.rows[0].event_type).toBe('InventoryReservationFailed');
    expect(outbox.rows[0].payload.reason).toBe('INSUFFICIENT_STOCK');

    const stock = await pool.query('SELECT available_quantity FROM products WHERE sku = $1', [sku]);
    expect(stock.rows[0].available_quantity).toBe(1);
  });

  it('an unknown SKU fails with UNKNOWN_SKU', async () => {
    const orderId = crypto.randomUUID();
    await publishOrderCreated(
      orderId,
      crypto.randomUUID(),
      [{ sku: 'SKU-DOES-NOT-EXIST', quantity: 1 }],
      crypto.randomUUID(),
    );

    await waitFor(async () => {
      const row = await pool.query('SELECT 1 FROM outbox_events WHERE aggregate_id = $1', [
        orderId,
      ]);
      return (row.rowCount ?? 0) > 0;
    });

    const outbox = await pool.query('SELECT payload FROM outbox_events WHERE aggregate_id = $1', [
      orderId,
    ]);
    expect(outbox.rows[0].payload.reason).toBe('UNKNOWN_SKU');
  });

  it('duplicate delivery of the same event id does not reserve inventory twice (inbox dedup)', async () => {
    // Drives the consumer handler directly (bypassing NATS' own broker-level
    // dedup window) to prove the INBOX table, not JetStream's dedup, is what
    // makes this safe — see demo-system/README.md.
    const sku = `SKU-DUP-${crypto.randomUUID()}`;
    await seedProduct(sku, 10, 500);
    const orderId = crypto.randomUUID();
    const eventId = crypto.randomUUID();
    const envelope = buildEnvelope({
      eventId,
      eventType: 'OrderCreated',
      eventVersion: 1,
      aggregateId: orderId,
      correlationId: crypto.randomUUID(),
      producer: 'order-service',
      payload: {
        orderId,
        customerId: crypto.randomUUID(),
        items: [{ sku, quantity: 2 }],
        idempotencyKey: 'k',
      },
    });

    async function processOnce(): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await withIdempotentConsumption(
          client,
          'processed_events',
          'inventory-service-test',
          eventId,
          'OrderCreated',
          () => handleOrderCreated(envelope, client),
        );
        await client.query('COMMIT');
      } finally {
        client.release();
      }
    }

    await processOnce();
    await processOnce();

    const stock = await pool.query('SELECT available_quantity FROM products WHERE sku = $1', [sku]);
    expect(stock.rows[0].available_quantity).toBe(8);

    const outboxCount = await pool.query(
      'SELECT count(*)::int AS count FROM outbox_events WHERE aggregate_id = $1',
      [orderId],
    );
    expect(outboxCount.rows[0].count).toBe(1);
  });

  it('stock never goes negative under two overlapping reservation attempts for the same SKU', async () => {
    const sku = `SKU-RACE-${crypto.randomUUID()}`;
    await seedProduct(sku, 5, 500);

    const order1 = crypto.randomUUID();
    const order2 = crypto.randomUUID();

    await Promise.all([
      publishOrderCreated(order1, crypto.randomUUID(), [{ sku, quantity: 4 }], crypto.randomUUID()),
      publishOrderCreated(order2, crypto.randomUUID(), [{ sku, quantity: 4 }], crypto.randomUUID()),
    ]);

    await waitFor(async () => {
      const rows = await pool.query(
        'SELECT count(*)::int AS count FROM outbox_events WHERE aggregate_id IN ($1, $2)',
        [order1, order2],
      );
      return rows.rows[0].count === 2;
    });

    const stock = await pool.query('SELECT available_quantity FROM products WHERE sku = $1', [sku]);
    expect(stock.rows[0].available_quantity).toBeGreaterThanOrEqual(0);

    const outcomes = await pool.query(
      'SELECT event_type FROM outbox_events WHERE aggregate_id IN ($1, $2)',
      [order1, order2],
    );
    // Only one of the two orders (5 in stock, 4+4 requested) can succeed.
    const reserved = outcomes.rows.filter(
      (r: { event_type: string }) => r.event_type === 'InventoryReserved',
    );
    expect(reserved.length).toBe(1);
  });
});
