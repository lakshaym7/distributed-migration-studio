import type { PoolClient } from 'pg';
import type { EventEnvelope } from '@demo/shared';
import type { Logger } from '@dms/observability';
import { applyOrderTransition } from '../domain/order-transitions.js';

interface InventoryReservedPayload {
  orderId: string;
}

interface InventoryReservationFailedPayload {
  orderId: string;
  reason: 'INSUFFICIENT_STOCK' | 'UNKNOWN_SKU';
}

/** Bound to `demo.inventory.>` — handles both InventoryReserved.v1 and InventoryReservationFailed.v1. */
export function createInventoryOutcomeHandler(logger: Logger) {
  return async function handleInventoryOutcome(
    envelope: EventEnvelope,
    client: PoolClient,
  ): Promise<void> {
    if (envelope.eventType === 'InventoryReserved') {
      const payload = envelope.payload as InventoryReservedPayload;
      await applyOrderTransition(
        client,
        payload.orderId,
        { type: 'INVENTORY_RESERVED' },
        envelope.correlationId,
        envelope.eventId,
        logger,
      );
    } else if (envelope.eventType === 'InventoryReservationFailed') {
      const payload = envelope.payload as InventoryReservationFailedPayload;
      await applyOrderTransition(
        client,
        payload.orderId,
        { type: 'INVENTORY_RESERVATION_FAILED', reason: payload.reason },
        envelope.correlationId,
        envelope.eventId,
        logger,
      );
    }
  };
}
