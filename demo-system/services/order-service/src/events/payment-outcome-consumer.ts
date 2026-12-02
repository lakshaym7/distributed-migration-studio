import type { PoolClient } from 'pg';
import type { EventEnvelope } from '@demo/shared';
import type { Logger } from '@dms/observability';
import { applyOrderTransition } from '../domain/order-transitions.js';

interface PaymentOutcomePayload {
  orderId: string;
}

/** Bound to `demo.payments.>` — handles both PaymentAuthorized.v1 and PaymentFailed.v1. */
export function createPaymentOutcomeHandler(logger: Logger) {
  return async function handlePaymentOutcome(
    envelope: EventEnvelope,
    client: PoolClient,
  ): Promise<void> {
    const payload = envelope.payload as PaymentOutcomePayload;
    const event =
      envelope.eventType === 'PaymentAuthorized'
        ? ({ type: 'PAYMENT_AUTHORIZED' } as const)
        : ({ type: 'PAYMENT_FAILED' } as const);

    await applyOrderTransition(
      client,
      payload.orderId,
      event,
      envelope.correlationId,
      envelope.eventId,
      logger,
    );
  };
}
