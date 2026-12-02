import type { PoolClient } from 'pg';
import type { EventEnvelope } from '@demo/shared';
import { insertNotification } from '../domain/notification-repository.js';

interface OrderOutcomePayload {
  orderId: string;
  customerId: string;
}

/**
 * Handles one OrderConfirmed.v1 or OrderFailed.v1 event. index.ts runs two
 * durable consumers bound to `demo.orders.confirmed` and `demo.orders.failed`
 * specifically (not the broader `demo.orders.>`), so OrderCreated.v1 never
 * reaches this handler at all.
 */
export async function handleOrderOutcome(
  envelope: EventEnvelope,
  client: PoolClient,
): Promise<void> {
  const payload = envelope.payload as OrderOutcomePayload;
  await insertNotification(client, {
    orderId: payload.orderId,
    customerId: payload.customerId,
    kind: envelope.eventType === 'OrderConfirmed' ? 'ORDER_CONFIRMED' : 'ORDER_FAILED',
  });
}
