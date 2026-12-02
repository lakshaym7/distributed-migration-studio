/**
 * Scenario: deterministic payment decline.
 *
 * SKU-DECLINE has plenty of stock, so inventory reservation succeeds —
 * but payment-service's documented, deterministic rule always declines
 * any order that contains it (no randomness). Drives the real async saga:
 *   OrderCreated -> InventoryReserved (stock IS consumed)
 *   -> payment-service declines -> PaymentFailed
 *   -> order-service transitions to FAILED -> OrderFailed
 *   -> notification-service records a failure notification.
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

const SKU = 'SKU-DECLINE';
const QUANTITY = 1;

async function main(): Promise<void> {
  const correlationId = newCorrelationId();
  console.log(`Running payment-failure scenario (correlationId=${correlationId})`);

  const user = await ensureDemoUser(correlationId, 'payment-failure');
  console.log(`  user ready: userId=${user.userId} customerId=${user.customerId}`);

  const stockBefore = await getProduct(SKU);
  console.log(`  ${SKU} stock before order: ${stockBefore.availableQuantity}`);

  const idempotencyKey = `payment-failure-${correlationId}`;
  const order = await createDemoOrder(correlationId, idempotencyKey, user.customerId, [
    { sku: SKU, quantity: QUANTITY },
  ]);
  console.log(`  order created: orderId=${order.orderId} state=${order.state}`);

  const finalOrder = await waitForOrderToSettle(order.orderId);
  const stockAfter = await getProduct(SKU);
  const notifications = await waitForNotifications(order.orderId);

  printSummary('Payment-failure scenario result', {
    correlationId,
    userId: user.userId,
    customerId: user.customerId,
    orderId: finalOrder.orderId,
    finalState: finalOrder.state,
    failureReason: finalOrder.failureReason,
    stockBefore: stockBefore.availableQuantity,
    stockAfter: stockAfter.availableQuantity,
    stockConsumed: stockBefore.availableQuantity - stockAfter.availableQuantity,
    notificationCount: notifications.length,
  });

  if (finalOrder.state !== 'FAILED' || finalOrder.failureReason !== 'PAYMENT_DECLINED') {
    throw new Error(
      `Expected order to fail with PAYMENT_DECLINED, got state=${finalOrder.state} reason=${finalOrder.failureReason}`,
    );
  }
  if (stockAfter.availableQuantity !== stockBefore.availableQuantity - QUANTITY) {
    throw new Error(
      'Stock should have been reserved (and stays reserved) even though payment was declined',
    );
  }
  if (notifications.length === 0) {
    throw new Error('Expected at least one notification to be recorded for the failed order');
  }

  console.log('Payment-failure scenario PASSED.');
}

main().catch((error: unknown) => {
  console.error('Payment-failure scenario FAILED');
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
