/**
 * Subject convention: `demo.<domain>.<event-name-kebab>`. One mapping,
 * shared by every service's outbox publisher and every consumer's
 * `ensureConsumer` filter subject, so they can never drift apart.
 */
const EVENT_SUBJECTS: Record<string, string> = {
  UserCreated: 'demo.users.created',
  OrderCreated: 'demo.orders.created',
  OrderConfirmed: 'demo.orders.confirmed',
  OrderFailed: 'demo.orders.failed',
  InventoryReserved: 'demo.inventory.reserved',
  InventoryReservationFailed: 'demo.inventory.reservation-failed',
  PaymentAuthorized: 'demo.payments.authorized',
  PaymentFailed: 'demo.payments.failed',
};

export function subjectForEventType(eventType: string): string {
  const subject = EVENT_SUBJECTS[eventType];
  if (!subject) {
    throw new Error(`No NATS subject configured for event type "${eventType}"`);
  }
  return subject;
}

export const ORDER_OUTCOME_SUBJECTS = 'demo.orders.>';
export const INVENTORY_OUTCOME_SUBJECTS = 'demo.inventory.>';
export const PAYMENT_OUTCOME_SUBJECTS = 'demo.payments.>';
