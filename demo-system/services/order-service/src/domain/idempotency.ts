import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { CreateOrderRequest } from './order.js';

/** Deterministic hash of the semantically-relevant request fields, order-of-items-independent. */
export function hashRequest(request: CreateOrderRequest): string {
  const canonical = JSON.stringify({
    customerId: request.customerId,
    items: [...request.items]
      .map((item) => ({ sku: item.sku, quantity: item.quantity }))
      .sort((a, b) => a.sku.localeCompare(b.sku)),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

export interface IdempotencyRecord {
  requestHash: string;
  orderId: string;
  responseStatus: number;
  responseBody: unknown;
}

export async function findIdempotencyRecord(
  client: PoolClient,
  key: string,
): Promise<IdempotencyRecord | undefined> {
  const result = await client.query<{
    request_hash: string;
    order_id: string;
    response_status: number;
    response_body: unknown;
  }>(
    'SELECT request_hash, order_id, response_status, response_body FROM idempotency_keys WHERE idempotency_key = $1',
    [key],
  );
  const row = result.rows[0];
  if (!row) return undefined;
  return {
    requestHash: row.request_hash,
    orderId: row.order_id,
    responseStatus: row.response_status,
    responseBody: row.response_body,
  };
}

export async function insertIdempotencyRecord(
  client: PoolClient,
  key: string,
  requestHash: string,
  orderId: string,
  responseStatus: number,
  responseBody: unknown,
): Promise<void> {
  await client.query(
    `INSERT INTO idempotency_keys (idempotency_key, request_hash, order_id, response_status, response_body)
     VALUES ($1, $2, $3, $4, $5)`,
    [key, requestHash, orderId, responseStatus, JSON.stringify(responseBody)],
  );
}
