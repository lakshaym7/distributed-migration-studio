import type { Pool } from 'pg';
import { insertOutboxEvent } from '@demo/shared';
import { currentTraceparent } from '@dms/observability';
import type { CreateOrderRequest, Order } from './order.js';
import { insertOrder } from './order-repository.js';
import { findIdempotencyRecord, hashRequest, insertIdempotencyRecord } from './idempotency.js';
import type { CustomerValidation } from './customer-validation.js';

export type CreateOrderOutcome =
  | { kind: 'created'; status: 201; order: Order }
  | { kind: 'replayed'; status: 200; order: Order }
  | { kind: 'conflict'; status: 409 }
  | { kind: 'invalid_customer'; status: 400 }
  | { kind: 'dependency_unavailable'; status: 503 };

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505'
  );
}

/**
 * The full order-creation flow: idempotency-key check (fast path, no
 * transaction), synchronous customer validation, then an atomic
 * order+items+outbox+idempotency-record transaction. See
 * demo-system/README.md for the exact Idempotency-Key contract.
 */
export async function createOrder(
  pool: Pool,
  request: CreateOrderRequest,
  idempotencyKey: string,
  correlationId: string,
  validateCustomer: (customerId: string) => Promise<CustomerValidation>,
): Promise<CreateOrderOutcome> {
  const requestHash = hashRequest(request);

  const fastPathClient = await pool.connect();
  let existing;
  try {
    existing = await findIdempotencyRecord(fastPathClient, idempotencyKey);
  } finally {
    fastPathClient.release();
  }
  if (existing) {
    if (existing.requestHash !== requestHash) {
      return { kind: 'conflict', status: 409 };
    }
    return { kind: 'replayed', status: 200, order: existing.responseBody as Order };
  }

  const validation = await validateCustomer(request.customerId);
  if (validation === 'not_found') {
    return { kind: 'invalid_customer', status: 400 };
  }
  if (validation === 'unavailable') {
    return { kind: 'dependency_unavailable', status: 503 };
  }

  const orderId = crypto.randomUUID();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await insertOrder(client, orderId, request.customerId, request.items, correlationId);
    await insertOutboxEvent(client, 'outbox_events', {
      id: crypto.randomUUID(),
      aggregateId: orderId,
      eventType: 'OrderCreated',
      eventVersion: 1,
      payload: { orderId, customerId: request.customerId, items: request.items, idempotencyKey },
      correlationId,
      traceparent: currentTraceparent(),
    });

    const order: Order = {
      orderId,
      customerId: request.customerId,
      items: request.items,
      state: 'PENDING',
      createdAt: new Date().toISOString(),
    };

    try {
      await insertIdempotencyRecord(client, idempotencyKey, requestHash, orderId, 201, order);
    } catch (error) {
      if (isUniqueViolation(error)) {
        // A concurrent request with the same key won the race between our
        // fast-path check and this insert. Roll back our order entirely —
        // only the winner's order should exist — and return its result.
        await client.query('ROLLBACK');
        const winner = await findIdempotencyRecord(client, idempotencyKey);
        if (winner) {
          if (winner.requestHash !== requestHash) return { kind: 'conflict', status: 409 };
          return { kind: 'replayed', status: 200, order: winner.responseBody as Order };
        }
      }
      throw error;
    }

    await client.query('COMMIT');
    return { kind: 'created', status: 201, order };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
