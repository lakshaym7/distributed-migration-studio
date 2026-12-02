import type { PoolClient } from 'pg';
import type { EventEnvelope } from '@demo/shared';
import { insertOutboxEvent } from '@demo/shared';
import { currentTraceparent } from '@dms/observability';
import { reserveItems } from '../domain/reservation.js';
import type { OrderItemInput } from '../domain/product.js';

interface OrderCreatedPayload {
  orderId: string;
  customerId: string;
  items: OrderItemInput[];
}

/**
 * Handles one OrderCreated.v1 event: reserves stock, then publishes either
 * InventoryReserved.v1 or InventoryReservationFailed.v1 via the outbox in
 * the SAME transaction — both are valid business outcomes and both commit
 * normally. Only a genuine technical failure (a query throwing) should
 * propagate and roll the transaction back for redelivery.
 */
export async function handleOrderCreated(
  envelope: EventEnvelope,
  client: PoolClient,
): Promise<void> {
  const payload = envelope.payload as OrderCreatedPayload;
  const result = await reserveItems(client, payload.orderId, payload.items);

  if (result.success) {
    await insertOutboxEvent(client, 'outbox_events', {
      id: crypto.randomUUID(),
      aggregateId: payload.orderId,
      eventType: 'InventoryReserved',
      eventVersion: 1,
      payload: {
        orderId: payload.orderId,
        customerId: payload.customerId,
        reservations: result.reservations,
        totalAmountCents: result.totalAmountCents,
      },
      correlationId: envelope.correlationId,
      causationId: envelope.eventId,
      traceparent: currentTraceparent(),
    });
  } else {
    await insertOutboxEvent(client, 'outbox_events', {
      id: crypto.randomUUID(),
      aggregateId: payload.orderId,
      eventType: 'InventoryReservationFailed',
      eventVersion: 1,
      payload: {
        orderId: payload.orderId,
        customerId: payload.customerId,
        reason: result.reason,
        sku: result.sku,
      },
      correlationId: envelope.correlationId,
      causationId: envelope.eventId,
      traceparent: currentTraceparent(),
    });
  }
}
