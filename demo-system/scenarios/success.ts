/**
 * Scenario: full successful purchase flow.
 *
 * Drives the real async saga end to end through public HTTP endpoints only:
 *   1. create/lookup a demo user
 *   2. read starting stock for SKU-001 (must have plenty seeded)
 *   3. POST /v1/orders with an Idempotency-Key (order-service persists
 *      order + outbox row atomically)
 *   4. outbox publisher -> OrderCreated -> inventory-service reserves stock
 *      -> InventoryReserved -> payment-service authorizes -> PaymentAuthorized
 *      -> order-service transitions to CONFIRMED -> OrderConfirmed
 *      -> notification-service records a notification
 *   5. poll the order until it reaches a terminal state
 *   6. print a summary of everything that happened
 *
 * This never calls inventory/payment/notification services directly for
 * the flow itself — only to observe outcomes, proving the event-driven
 * path actually ran.
 */
import {
  createDemoOrder,
  ensureDemoUser,
  getProduct,
  newCorrelationId,
  printSummary,
  waitForNotifications,
  waitForOrderToSettle,
} from './lib.js';

const SKU = 'SKU-001';
const QUANTITY = 2;

async function main(): Promise<void> {
  const correlationId = newCorrelationId();
  console.log(`Running success scenario (correlationId=${correlationId})`);

  const user = await ensureDemoUser(correlationId, 'success');
  console.log(`  user ready: userId=${user.userId} customerId=${user.customerId}`);

  const stockBefore = await getProduct(SKU);
  console.log(`  ${SKU} stock before order: ${stockBefore.availableQuantity}`);

  const idempotencyKey = `success-${correlationId}`;
  const order = await createDemoOrder(correlationId, idempotencyKey, user.customerId, [
    { sku: SKU, quantity: QUANTITY },
  ]);
  console.log(`  order created: orderId=${order.orderId} state=${order.state}`);

  const finalOrder = await waitForOrderToSettle(order.orderId);
  const stockAfter = await getProduct(SKU);
  const notifications = await waitForNotifications(order.orderId);

  printSummary('Success scenario result', {
    correlationId,
    userId: user.userId,
    customerId: user.customerId,
    orderId: finalOrder.orderId,
    finalState: finalOrder.state,
    stockBefore: stockBefore.availableQuantity,
    stockAfter: stockAfter.availableQuantity,
    stockConsumed: stockBefore.availableQuantity - stockAfter.availableQuantity,
    notificationCount: notifications.length,
  });

  if (finalOrder.state !== 'CONFIRMED') {
    throw new Error(
      `Expected order to reach CONFIRMED, got ${finalOrder.state} (${finalOrder.failureReason ?? 'no reason'})`,
    );
  }
  if (notifications.length === 0) {
    throw new Error('Expected at least one notification to be recorded for the confirmed order');
  }

  console.log('Success scenario PASSED.');
}

main().catch((error: unknown) => {
  console.error('Success scenario FAILED');
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
