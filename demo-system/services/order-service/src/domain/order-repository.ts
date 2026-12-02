import type { Pool, PoolClient } from 'pg';
import type { FailureReason, OrderState } from './order-state-machine.js';
import type { Order, OrderItem } from './order.js';

interface OrderRow {
  order_id: string;
  customer_id: string;
  state: OrderState;
  failure_reason: FailureReason | null;
  created_at: string;
}

export async function insertOrder(
  client: PoolClient,
  orderId: string,
  customerId: string,
  items: OrderItem[],
  correlationId: string,
): Promise<void> {
  await client.query(
    'INSERT INTO orders (order_id, customer_id, state, correlation_id) VALUES ($1, $2, $3, $4)',
    [orderId, customerId, 'PENDING', correlationId],
  );
  for (const item of items) {
    await client.query(
      'INSERT INTO order_items (id, order_id, sku, quantity) VALUES ($1, $2, $3, $4)',
      [crypto.randomUUID(), orderId, item.sku, item.quantity],
    );
  }
}

async function loadItems(client: Pool | PoolClient, orderId: string): Promise<OrderItem[]> {
  const result = await client.query<{ sku: string; quantity: number }>(
    'SELECT sku, quantity FROM order_items WHERE order_id = $1',
    [orderId],
  );
  return result.rows.map((row) => ({ sku: row.sku, quantity: row.quantity }));
}

export async function findOrderById(
  client: Pool | PoolClient,
  orderId: string,
): Promise<Order | undefined> {
  const result = await client.query<OrderRow>(
    'SELECT order_id, customer_id, state, failure_reason, created_at FROM orders WHERE order_id = $1',
    [orderId],
  );
  const row = result.rows[0];
  if (!row) return undefined;
  const items = await loadItems(client, orderId);
  return {
    orderId: row.order_id,
    customerId: row.customer_id,
    items,
    state: row.state,
    failureReason: row.failure_reason ?? undefined,
    createdAt: row.created_at,
  };
}

export interface OrderForUpdate {
  orderId: string;
  customerId: string;
  state: OrderState;
}

/** Locks the order row for the duration of the caller's transaction — prevents two concurrent event handlers from racing the same order's transition. */
export async function getOrderForUpdate(
  client: PoolClient,
  orderId: string,
): Promise<OrderForUpdate | undefined> {
  const result = await client.query<{ order_id: string; customer_id: string; state: OrderState }>(
    'SELECT order_id, customer_id, state FROM orders WHERE order_id = $1 FOR UPDATE',
    [orderId],
  );
  const row = result.rows[0];
  if (!row) return undefined;
  return { orderId: row.order_id, customerId: row.customer_id, state: row.state };
}

export async function updateOrderState(
  client: PoolClient,
  orderId: string,
  state: OrderState,
  failureReason?: FailureReason,
): Promise<void> {
  await client.query(
    'UPDATE orders SET state = $1, failure_reason = $2, updated_at = now() WHERE order_id = $3',
    [state, failureReason ?? null, orderId],
  );
}
