/**
 * True end-to-end tests: exercise the running demo system exclusively
 * through public HTTP endpoints on real ports, against real Postgres +
 * NATS JetStream. No handler is invoked directly and no database is
 * touched outside the services' own APIs — this is what proves the async,
 * event-driven saga actually works across process boundaries, not just
 * inside one service's integration-test process.
 *
 * Requires the full demo system running and seeded — see
 * vitest.e2e.config.ts. Never part of `pnpm test`; run via `pnpm demo:test:e2e`.
 */
import { describe, expect, it } from 'vitest';
import {
  SERVICE_URLS,
  createDemoOrder,
  ensureDemoUser,
  getProduct,
  newCorrelationId,
  request,
  waitForNotifications,
  waitForOrderToSettle,
} from '../../scenarios/lib.js';

describe('purchase flow (real HTTP, real async saga)', () => {
  it('a full successful order reaches CONFIRMED, consumes stock, and notifies', async () => {
    const correlationId = newCorrelationId();
    const user = await ensureDemoUser(correlationId, `e2e-success-${correlationId}`);
    const stockBefore = await getProduct('SKU-001');

    const order = await createDemoOrder(
      correlationId,
      `e2e-success-${correlationId}`,
      user.customerId,
      [{ sku: 'SKU-001', quantity: 1 }],
    );
    expect(order.state).toBe('PENDING');

    const finalOrder = await waitForOrderToSettle(order.orderId);
    expect(finalOrder.state).toBe('CONFIRMED');

    const stockAfter = await getProduct('SKU-001');
    expect(stockAfter.availableQuantity).toBe(stockBefore.availableQuantity - 1);

    const notifications = await waitForNotifications(order.orderId);
    expect(notifications.length).toBeGreaterThan(0);
    expect(notifications[0]?.customerId).toBe(user.customerId);
  });

  it('an order that exceeds available stock reaches FAILED without touching payment', async () => {
    const correlationId = newCorrelationId();
    const user = await ensureDemoUser(correlationId, `e2e-inv-fail-${correlationId}`);

    const order = await createDemoOrder(
      correlationId,
      `e2e-inv-fail-${correlationId}`,
      user.customerId,
      [{ sku: 'SKU-LOW', quantity: 999 }],
    );

    const finalOrder = await waitForOrderToSettle(order.orderId);
    expect(finalOrder.state).toBe('FAILED');
    expect(finalOrder.failureReason).toBe('INSUFFICIENT_STOCK');

    const notifications = await waitForNotifications(order.orderId);
    expect(notifications.length).toBeGreaterThan(0);
  });

  it('an order containing the decline-trigger SKU is deterministically declined at payment', async () => {
    const correlationId = newCorrelationId();
    const user = await ensureDemoUser(correlationId, `e2e-pay-fail-${correlationId}`);
    const stockBefore = await getProduct('SKU-DECLINE');

    const order = await createDemoOrder(
      correlationId,
      `e2e-pay-fail-${correlationId}`,
      user.customerId,
      [{ sku: 'SKU-DECLINE', quantity: 1 }],
    );

    const finalOrder = await waitForOrderToSettle(order.orderId);
    expect(finalOrder.state).toBe('FAILED');
    expect(finalOrder.failureReason).toBe('PAYMENT_DECLINED');

    // Stock was reserved (inventory succeeded) even though payment failed —
    // this demo intentionally does not implement compensating release.
    const stockAfter = await getProduct('SKU-DECLINE');
    expect(stockAfter.availableQuantity).toBe(stockBefore.availableQuantity - 1);
  });
});

describe('Idempotency-Key semantics over real HTTP', () => {
  it('replaying the same key with an equivalent body returns the same order and does not duplicate it', async () => {
    const correlationId = newCorrelationId();
    const user = await ensureDemoUser(correlationId, `e2e-idem-replay-${correlationId}`);
    const idempotencyKey = `e2e-idem-replay-${correlationId}`;
    const items = [{ sku: 'SKU-001', quantity: 1 }];

    const stockBefore = await getProduct('SKU-001');

    const first = await createDemoOrder(correlationId, idempotencyKey, user.customerId, items);
    const second = await createDemoOrder(correlationId, idempotencyKey, user.customerId, items);

    expect(second.orderId).toBe(first.orderId);

    // Only one order was actually created and only one reservation made —
    // proven by stock dropping by exactly 1, not 2, once the (single)
    // order settles.
    await waitForOrderToSettle(first.orderId);
    const stockAfter = await getProduct('SKU-001');
    expect(stockAfter.availableQuantity).toBe(stockBefore.availableQuantity - 1);
  });

  it('reusing the same key with a different body is rejected with 409, not silently accepted', async () => {
    const correlationId = newCorrelationId();
    const user = await ensureDemoUser(correlationId, `e2e-idem-conflict-${correlationId}`);
    const idempotencyKey = `e2e-idem-conflict-${correlationId}`;

    await createDemoOrder(correlationId, idempotencyKey, user.customerId, [
      { sku: 'SKU-001', quantity: 1 },
    ]);

    const conflicting = await request(`${SERVICE_URLS.order}/v1/orders`, {
      method: 'POST',
      headers: { 'x-correlation-id': correlationId, 'idempotency-key': idempotencyKey },
      body: { customerId: user.customerId, items: [{ sku: 'SKU-001', quantity: 2 }] },
    });

    expect(conflicting.status).toBe(409);
  });

  it('a request with no Idempotency-Key header is rejected with 400', async () => {
    const correlationId = newCorrelationId();
    const response = await request(`${SERVICE_URLS.order}/v1/orders`, {
      method: 'POST',
      headers: { 'x-correlation-id': correlationId },
      body: { customerId: crypto.randomUUID(), items: [{ sku: 'SKU-001', quantity: 1 }] },
    });
    expect(response.status).toBe(400);
  });
});
