export type OrderState = 'PENDING' | 'INVENTORY_RESERVED' | 'CONFIRMED' | 'FAILED';
export type FailureReason = 'INSUFFICIENT_STOCK' | 'UNKNOWN_SKU' | 'PAYMENT_DECLINED';

export type TransitionEvent =
  | { type: 'INVENTORY_RESERVED' }
  | { type: 'INVENTORY_RESERVATION_FAILED'; reason: 'INSUFFICIENT_STOCK' | 'UNKNOWN_SKU' }
  | { type: 'PAYMENT_AUTHORIZED' }
  | { type: 'PAYMENT_FAILED' };

export type TransitionResult =
  { allowed: true; nextState: OrderState; failureReason?: FailureReason } | { allowed: false };

/**
 * Pure, side-effect-free order state machine.
 *
 * ```text
 * PENDING --InventoryReserved--> INVENTORY_RESERVED --PaymentAuthorized--> CONFIRMED
 *   \--InventoryReservationFailed--> FAILED       \--PaymentFailed--> FAILED
 * ```
 *
 * CONFIRMED and FAILED are terminal: every transition attempted from them
 * is illegal (`allowed: false`) — including a repeat of the same event,
 * which is exactly what duplicate delivery looks like from here. Callers
 * must treat `allowed: false` as a safe no-op, not an error.
 */
export function transition(currentState: OrderState, event: TransitionEvent): TransitionResult {
  if (currentState === 'PENDING' && event.type === 'INVENTORY_RESERVED') {
    return { allowed: true, nextState: 'INVENTORY_RESERVED' };
  }
  if (currentState === 'PENDING' && event.type === 'INVENTORY_RESERVATION_FAILED') {
    return { allowed: true, nextState: 'FAILED', failureReason: event.reason };
  }
  if (currentState === 'INVENTORY_RESERVED' && event.type === 'PAYMENT_AUTHORIZED') {
    return { allowed: true, nextState: 'CONFIRMED' };
  }
  if (currentState === 'INVENTORY_RESERVED' && event.type === 'PAYMENT_FAILED') {
    return { allowed: true, nextState: 'FAILED', failureReason: 'PAYMENT_DECLINED' };
  }
  return { allowed: false };
}
