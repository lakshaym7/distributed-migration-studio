/**
 * Scenario: insufficient inventory.
 *
 * SKU-LOW is seeded with only 1 unit available. Ordering more than that
 * drives the real async saga to a failure outcome:
 *   OrderCreated -> inventory-service can't reserve enough stock
 *   -> InventoryReservationFailed (reason=INSUFFICIENT_STOCK)
 *   -> order-service transitions straight to FAILED (payment is never
 *      contacted) -> OrderFailed -> notification-service records a
 *      failure notification.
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

const SKU = 'SKU-LOW';
const QUANTITY = 999; // deliberately far more than the seeded stock

async function main(): Promise<void> {
  const correlationId = newCorrelationId();
  console.log(`Running inventory-failure scenario (correlationId=${correlationId})`);

  const user = await ensureDemoUser(correlationId, 'inventory-failure');
  console.log(`  user ready: userId=${user.userId} customerId=${user.customerId}`);

  const stockBefore = await getProduct(SKU);
  console.log(`  ${SKU} stock before order: ${stockBefore.availableQuantity}`);

  const idempotencyKey = `inventory-failure-${correlationId}`;
  const order = await createDemoOrder(correlationId, idempotencyKey, user.customerId, [
    { sku: SKU, quantity: QUANTITY },
  ]);
  console.log(`  order created: orderId=${order.orderId} state=${order.state}`);

  const finalOrder = await waitForOrderToSettle(order.orderId);
  const stockAfter = await getProduct(SKU);
  const notifications = await waitForNotifications(order.orderId);

  printSummary('Inventory-failure scenario result', {
    correlationId,
    userId: user.userId,
    customerId: user.customerId,
    orderId: finalOrder.orderId,
    finalState: finalOrder.state,
    failureReason: finalOrder.failureReason,
    stockBefore: stockBefore.availableQuantity,
    stockAfter: stockAfter.availableQuantity,
    notificationCount: notifications.length,
  });

  if (finalOrder.state !== 'FAILED' || finalOrder.failureReason !== 'INSUFFICIENT_STOCK') {
    throw new Error(
      `Expected order to fail with INSUFFICIENT_STOCK, got state=${finalOrder.state} reason=${finalOrder.failureReason}`,
    );
  }
  if (stockAfter.availableQuantity !== stockBefore.availableQuantity) {
    throw new Error(
      'Stock must be unchanged when reservation fails (no partial reservation should be left behind)',
    );
  }
  if (notifications.length === 0) {
    throw new Error('Expected at least one notification to be recorded for the failed order');
  }

  console.log('Inventory-failure scenario PASSED.');
}

main().catch((error: unknown) => {
  console.error('Inventory-failure scenario FAILED');
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
