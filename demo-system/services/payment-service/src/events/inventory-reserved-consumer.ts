import type { PoolClient } from 'pg';
import type { EventEnvelope } from '@demo/shared';
import { insertOutboxEvent } from '@demo/shared';
import { currentTraceparent } from '@dms/observability';
import { decideAuthorization } from '../domain/authorization.js';
import { insertAuthorization } from '../domain/authorization-repository.js';

interface InventoryReservedPayload {
  orderId: string;
  customerId: string;
  reservations: Array<{ sku: string; quantity: number; unitPriceCents: number }>;
  totalAmountCents: number;
}

export async function handleInventoryReserved(
  envelope: EventEnvelope,
  client: PoolClient,
): Promise<void> {
  const payload = envelope.payload as InventoryReservedPayload;
  const decision = decideAuthorization(payload.reservations);

  if (decision.status === 'AUTHORIZED') {
    const authorizationId = crypto.randomUUID();
    await insertAuthorization(client, {
      orderId: payload.orderId,
      customerId: payload.customerId,
      amountCents: payload.totalAmountCents,
      status: 'AUTHORIZED',
      authorizationId,
    });
    await insertOutboxEvent(client, 'outbox_events', {
      id: crypto.randomUUID(),
      aggregateId: payload.orderId,
      eventType: 'PaymentAuthorized',
      eventVersion: 1,
      payload: {
        orderId: payload.orderId,
        customerId: payload.customerId,
        amountCents: payload.totalAmountCents,
        authorizationId,
      },
      correlationId: envelope.correlationId,
      causationId: envelope.eventId,
      traceparent: currentTraceparent(),
    });
  } else {
    await insertAuthorization(client, {
      orderId: payload.orderId,
      customerId: payload.customerId,
      amountCents: payload.totalAmountCents,
      status: 'DECLINED',
      authorizationId: null,
    });
    await insertOutboxEvent(client, 'outbox_events', {
      id: crypto.randomUUID(),
      aggregateId: payload.orderId,
      eventType: 'PaymentFailed',
      eventVersion: 1,
      payload: { orderId: payload.orderId, customerId: payload.customerId, reason: 'DECLINED' },
      correlationId: envelope.correlationId,
      causationId: envelope.eventId,
      traceparent: currentTraceparent(),
    });
  }
}
