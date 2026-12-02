/**
 * Requires real Postgres (migrated) + NATS: `pnpm demo:infra:up && pnpm demo:migrate`.
 * Not part of `pnpm test` — run via `pnpm demo:test:integration`.
 *
 * Uses a fake `validateCustomer` (not a running user-service) for the
 * order-creation tests, so this file only needs Postgres/NATS — the real
 * cross-service HTTP call is exercised by the full end-to-end scenario
 * (`pnpm demo:scenario:success`) and `pnpm demo:test:e2e`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool, type PoolClient } from 'pg';
import { connect } from 'nats';
import type { NatsConnection } from 'nats';
import { createLogger } from '@dms/observability';
import { loadDemoServiceEnv } from '@dms/config';
import {
  DEMO_STREAM_NAME,
  DEMO_STREAM_SUBJECTS,
  buildEnvelope,
  ensureStream,
  withIdempotentConsumption,
} from '@demo/shared';
import type { EventEnvelope } from '@demo/shared';
import { createOrder } from '../domain/create-order.js';
import type { CreateOrderRequest } from '../domain/order.js';
import type { CustomerValidation } from '../domain/customer-validation.js';
import { createInventoryOutcomeHandler } from '../events/inventory-outcome-consumer.js';
import { createPaymentOutcomeHandler } from '../events/payment-outcome-consumer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../../../../.env') });

const env = loadDemoServiceEnv('order-service', 'ORDER_SERVICE', 4002);
const logger = createLogger({ serviceName: 'order-service-integration-test', level: 'silent' });

let pool: Pool;
let natsConnection: NatsConnection;

const inventoryHandler = createInventoryOutcomeHandler(logger);
const paymentHandler = createPaymentOutcomeHandler(logger);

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
});

afterAll(async () => {
  await Promise.allSettled([pool.end(), natsConnection.close()]);
});

function fakeValidateCustomer(result: CustomerValidation = 'valid') {
  return async (): Promise<CustomerValidation> => result;
}

function newOrderRequest(overrides: Partial<CreateOrderRequest> = {}): CreateOrderRequest {
  return {
    customerId: crypto.randomUUID(),
    items: [{ sku: 'SKU-001', quantity: 1 }],
    ...overrides,
  };
}

/** Drives a consumer handler directly (no NATS round trip) — deterministic, and reusable for duplicate-delivery tests. */
async function processEvent(
  handler: (envelope: EventEnvelope, client: PoolClient) => Promise<void>,
  envelope: EventEnvelope,
  consumerName: string,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await withIdempotentConsumption(
      client,
      'processed_events',
      consumerName,
      envelope.eventId,
      envelope.eventType,
      () => handler(envelope, client),
    );
    await client.query('COMMIT');
  } finally {
    client.release();
  }
}

function inventoryReservedEnvelope(orderId: string, correlationId: string): EventEnvelope {
  return buildEnvelope({
    eventId: crypto.randomUUID(),
    eventType: 'InventoryReserved',
    eventVersion: 1,
    aggregateId: orderId,
    correlationId,
    producer: 'inventory-service',
    payload: { orderId, customerId: crypto.randomUUID(), reservations: [], totalAmountCents: 1000 },
  });
}

function inventoryReservationFailedEnvelope(orderId: string, correlationId: string): EventEnvelope {
  return buildEnvelope({
    eventId: crypto.randomUUID(),
    eventType: 'InventoryReservationFailed',
    eventVersion: 1,
    aggregateId: orderId,
    correlationId,
    producer: 'inventory-service',
    payload: { orderId, customerId: crypto.randomUUID(), reason: 'INSUFFICIENT_STOCK' },
  });
}

function paymentAuthorizedEnvelope(orderId: string, correlationId: string): EventEnvelope {
  return buildEnvelope({
    eventId: crypto.randomUUID(),
    eventType: 'PaymentAuthorized',
    eventVersion: 1,
    aggregateId: orderId,
    correlationId,
    producer: 'payment-service',
    payload: {
      orderId,
      customerId: crypto.randomUUID(),
      amountCents: 1000,
      authorizationId: crypto.randomUUID(),
    },
  });
}

function paymentFailedEnvelope(orderId: string, correlationId: string): EventEnvelope {
  return buildEnvelope({
    eventId: crypto.randomUUID(),
    eventType: 'PaymentFailed',
    eventVersion: 1,
    aggregateId: orderId,
    correlationId,
    producer: 'payment-service',
    payload: { orderId, customerId: crypto.randomUUID(), reason: 'DECLINED' },
  });
}

describe('createOrder — idempotency and atomicity against real Postgres', () => {
  it('creates an order and its OrderCreated outbox row atomically', async () => {
    const request = newOrderRequest();
    const outcome = await createOrder(
      pool,
      request,
      `key-${crypto.randomUUID()}`,
      crypto.randomUUID(),
      fakeValidateCustomer(),
    );

    expect(outcome.kind).toBe('created');
    if (outcome.kind !== 'created') return;

    const outbox = await pool.query(
      'SELECT event_type FROM outbox_events WHERE aggregate_id = $1',
      [outcome.order.orderId],
    );
    expect(outbox.rows[0].event_type).toBe('OrderCreated');
  });

  it('repeating the same idempotency key with an equivalent request returns the original order — no second order created', async () => {
    const key = `key-${crypto.randomUUID()}`;
    const request = newOrderRequest();

    const first = await createOrder(
      pool,
      request,
      key,
      crypto.randomUUID(),
      fakeValidateCustomer(),
    );
    const second = await createOrder(
      pool,
      request,
      key,
      crypto.randomUUID(),
      fakeValidateCustomer(),
    );

    expect(first.kind).toBe('created');
    expect(second.kind).toBe('replayed');
    if (first.kind !== 'created' || second.kind !== 'replayed') return;
    expect(second.order.orderId).toBe(first.order.orderId);

    const count = await pool.query(
      'SELECT count(*)::int AS count FROM orders WHERE order_id = $1',
      [first.order.orderId],
    );
    expect(count.rows[0].count).toBe(1);
  });

  it('reusing the same idempotency key with a different request returns a conflict', async () => {
    const key = `key-${crypto.randomUUID()}`;
    await createOrder(pool, newOrderRequest(), key, crypto.randomUUID(), fakeValidateCustomer());

    const conflict = await createOrder(
      pool,
      newOrderRequest({ items: [{ sku: 'SKU-002', quantity: 9 }] }),
      key,
      crypto.randomUUID(),
      fakeValidateCustomer(),
    );

    expect(conflict.kind).toBe('conflict');
  });

  it('does not create an order (or any outbox row) when the customer cannot be validated', async () => {
    const key = `key-${crypto.randomUUID()}`;
    const outcome = await createOrder(
      pool,
      newOrderRequest(),
      key,
      crypto.randomUUID(),
      fakeValidateCustomer('not_found'),
    );

    expect(outcome.kind).toBe('invalid_customer');
    const idempotencyRow = await pool.query(
      'SELECT 1 FROM idempotency_keys WHERE idempotency_key = $1',
      [key],
    );
    expect(idempotencyRow.rowCount).toBe(0);
  });

  it('reports dependency_unavailable (not invalid_customer) when user-service cannot be reached', async () => {
    const outcome = await createOrder(
      pool,
      newOrderRequest(),
      `key-${crypto.randomUUID()}`,
      crypto.randomUUID(),
      fakeValidateCustomer('unavailable'),
    );
    expect(outcome.kind).toBe('dependency_unavailable');
  });
});

describe('order state machine against real Postgres', () => {
  async function createConfirmableOrder(): Promise<{ orderId: string; correlationId: string }> {
    const correlationId = crypto.randomUUID();
    const outcome = await createOrder(
      pool,
      newOrderRequest(),
      `key-${crypto.randomUUID()}`,
      correlationId,
      fakeValidateCustomer(),
    );
    if (outcome.kind !== 'created') throw new Error('expected created');
    return { orderId: outcome.order.orderId, correlationId };
  }

  it('a successful order reaches CONFIRMED after InventoryReserved then PaymentAuthorized', async () => {
    const { orderId, correlationId } = await createConfirmableOrder();

    await processEvent(
      inventoryHandler,
      inventoryReservedEnvelope(orderId, correlationId),
      'order-service-test',
    );
    const afterInventory = await pool.query('SELECT state FROM orders WHERE order_id = $1', [
      orderId,
    ]);
    expect(afterInventory.rows[0].state).toBe('INVENTORY_RESERVED');

    await processEvent(
      paymentHandler,
      paymentAuthorizedEnvelope(orderId, correlationId),
      'order-service-test',
    );
    const afterPayment = await pool.query('SELECT state FROM orders WHERE order_id = $1', [
      orderId,
    ]);
    expect(afterPayment.rows[0].state).toBe('CONFIRMED');

    const confirmedOutbox = await pool.query(
      "SELECT correlation_id FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'OrderConfirmed'",
      [orderId],
    );
    expect(confirmedOutbox.rows).toHaveLength(1);
    // Correlation id propagates end to end from the original OrderCreated call.
    expect(confirmedOutbox.rows[0].correlation_id).toBe(correlationId);
  });

  it('an insufficient-inventory order reaches FAILED with the right reason', async () => {
    const { orderId, correlationId } = await createConfirmableOrder();

    await processEvent(
      inventoryHandler,
      inventoryReservationFailedEnvelope(orderId, correlationId),
      'order-service-test',
    );

    const order = await pool.query('SELECT state, failure_reason FROM orders WHERE order_id = $1', [
      orderId,
    ]);
    expect(order.rows[0].state).toBe('FAILED');
    expect(order.rows[0].failure_reason).toBe('INSUFFICIENT_STOCK');

    const outbox = await pool.query(
      "SELECT payload FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'OrderFailed'",
      [orderId],
    );
    expect(outbox.rows[0].payload.reason).toBe('INSUFFICIENT_STOCK');
  });

  it('a declined payment reaches FAILED(PAYMENT_DECLINED) only after inventory was reserved', async () => {
    const { orderId, correlationId } = await createConfirmableOrder();
    await processEvent(
      inventoryHandler,
      inventoryReservedEnvelope(orderId, correlationId),
      'order-service-test',
    );

    await processEvent(
      paymentHandler,
      paymentFailedEnvelope(orderId, correlationId),
      'order-service-test',
    );

    const order = await pool.query('SELECT state, failure_reason FROM orders WHERE order_id = $1', [
      orderId,
    ]);
    expect(order.rows[0].state).toBe('FAILED');
    expect(order.rows[0].failure_reason).toBe('PAYMENT_DECLINED');
  });

  it('a PaymentAuthorized event arriving before InventoryReserved is an illegal transition and is ignored, not corrupting state', async () => {
    const { orderId, correlationId } = await createConfirmableOrder();

    await processEvent(
      paymentHandler,
      paymentAuthorizedEnvelope(orderId, correlationId),
      'order-service-test',
    );

    const order = await pool.query('SELECT state FROM orders WHERE order_id = $1', [orderId]);
    expect(order.rows[0].state).toBe('PENDING');
    // Only the original OrderCreated row from createConfirmableOrder() —
    // the illegal PaymentAuthorized must not have added an OrderConfirmed/
    // OrderFailed row alongside it.
    const outbox = await pool.query(
      'SELECT event_type FROM outbox_events WHERE aggregate_id = $1',
      [orderId],
    );
    expect(outbox.rows.map((r: { event_type: string }) => r.event_type)).toEqual(['OrderCreated']);
  });

  it('duplicate delivery of the same terminal event does not create a second OrderConfirmed (inbox dedup)', async () => {
    const { orderId, correlationId } = await createConfirmableOrder();
    await processEvent(
      inventoryHandler,
      inventoryReservedEnvelope(orderId, correlationId),
      'order-service-test',
    );

    const paymentEnvelope = paymentAuthorizedEnvelope(orderId, correlationId);
    await processEvent(paymentHandler, paymentEnvelope, 'order-service-test');
    await processEvent(paymentHandler, paymentEnvelope, 'order-service-test'); // exact duplicate, same eventId

    const confirmedCount = await pool.query(
      "SELECT count(*)::int AS count FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'OrderConfirmed'",
      [orderId],
    );
    expect(confirmedCount.rows[0].count).toBe(1);

    const order = await pool.query('SELECT state FROM orders WHERE order_id = $1', [orderId]);
    expect(order.rows[0].state).toBe('CONFIRMED');
  });
});
