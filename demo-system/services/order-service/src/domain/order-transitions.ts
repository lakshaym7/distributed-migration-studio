import type { PoolClient } from 'pg';
import { insertOutboxEvent } from '@demo/shared';
import { currentTraceparent } from '@dms/observability';
import type { Logger } from '@dms/observability';
import { getOrderForUpdate, updateOrderState } from './order-repository.js';
import { transition } from './order-state-machine.js';
import type { TransitionEvent } from './order-state-machine.js';

/**
 * Applies one inbound event's transition to an order, inside the caller's
 * open transaction. An illegal transition (unknown order, wrong current
 * state — including a repeat of an event the order already processed) is
 * logged and treated as a safe no-op, never an error: this is what keeps
 * duplicate/out-of-order delivery from corrupting order state.
 */
export async function applyOrderTransition(
  client: PoolClient,
  orderId: string,
  event: TransitionEvent,
  correlationId: string,
  causationId: string,
  logger: Logger,
): Promise<void> {
  const order = await getOrderForUpdate(client, orderId);
  if (!order) {
    logger.warn({ orderId, event: event.type }, 'received event for unknown order — ignoring');
    return;
  }

  const result = transition(order.state, event);
  if (!result.allowed) {
    logger.info(
      { orderId, currentState: order.state, event: event.type },
      'illegal or duplicate order state transition ignored',
    );
    return;
  }

  await updateOrderState(client, orderId, result.nextState, result.failureReason);

  if (result.nextState === 'CONFIRMED') {
    await insertOutboxEvent(client, 'outbox_events', {
      id: crypto.randomUUID(),
      aggregateId: orderId,
      eventType: 'OrderConfirmed',
      eventVersion: 1,
      payload: { orderId, customerId: order.customerId },
      correlationId,
      causationId,
      traceparent: currentTraceparent(),
    });
  } else if (result.nextState === 'FAILED') {
    await insertOutboxEvent(client, 'outbox_events', {
      id: crypto.randomUUID(),
      aggregateId: orderId,
      eventType: 'OrderFailed',
      eventVersion: 1,
      payload: { orderId, customerId: order.customerId, reason: result.failureReason },
      correlationId,
      causationId,
      traceparent: currentTraceparent(),
    });
  }
}
