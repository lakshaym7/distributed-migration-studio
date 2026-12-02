import type { Pool, PoolClient } from 'pg';
import type { OrderItemInput } from './product.js';

export interface ReservedItem {
  sku: string;
  quantity: number;
  unitPriceCents: number;
}

export type ReserveItemsResult =
  | { success: true; reservations: ReservedItem[]; totalAmountCents: number }
  | { success: false; reason: 'INSUFFICIENT_STOCK' | 'UNKNOWN_SKU'; sku: string };

/**
 * Must run inside an already-open transaction on `client`. Reserves every
 * line item atomically: all-or-nothing across the whole order (a thrown or
 * returned failure for one item means no earlier item in the same call
 * stays reserved, once the caller rolls back the transaction).
 *
 * `SELECT ... FOR UPDATE` locks each product row for the duration of the
 * transaction, and the subsequent `UPDATE ... WHERE available_quantity >=
 * $quantity` is what actually prevents stock from ever going negative,
 * even under concurrent reservation attempts for the same SKU.
 */
export async function reserveItems(
  client: PoolClient,
  orderId: string,
  items: OrderItemInput[],
): Promise<ReserveItemsResult> {
  const reservations: ReservedItem[] = [];
  let totalAmountCents = 0;

  for (const item of items) {
    const productResult = await client.query<{
      available_quantity: number;
      unit_price_cents: number;
    }>('SELECT available_quantity, unit_price_cents FROM products WHERE sku = $1 FOR UPDATE', [
      item.sku,
    ]);
    const product = productResult.rows[0];
    if (!product) {
      return { success: false, reason: 'UNKNOWN_SKU', sku: item.sku };
    }
    if (product.available_quantity < item.quantity) {
      return { success: false, reason: 'INSUFFICIENT_STOCK', sku: item.sku };
    }

    const updateResult = await client.query(
      `UPDATE products
       SET available_quantity = available_quantity - $1, updated_at = now()
       WHERE sku = $2 AND available_quantity >= $1`,
      [item.quantity, item.sku],
    );
    if (updateResult.rowCount === 0) {
      // Defensive: the FOR UPDATE lock above should make this unreachable,
      // but never let stock go negative even if that assumption is wrong.
      return { success: false, reason: 'INSUFFICIENT_STOCK', sku: item.sku };
    }

    await client.query(
      'INSERT INTO reservations (id, order_id, sku, quantity) VALUES ($1, $2, $3, $4)',
      [crypto.randomUUID(), orderId, item.sku, item.quantity],
    );

    reservations.push({
      sku: item.sku,
      quantity: item.quantity,
      unitPriceCents: product.unit_price_cents,
    });
    totalAmountCents += product.unit_price_cents * item.quantity;
  }

  return { success: true, reservations, totalAmountCents };
}

export async function findProductBySku(client: Pool | PoolClient, sku: string) {
  const result = await client.query<{
    sku: string;
    available_quantity: number;
    unit_price_cents: number;
  }>('SELECT sku, available_quantity, unit_price_cents FROM products WHERE sku = $1', [sku]);
  const row = result.rows[0];
  if (!row) return undefined;
  return {
    sku: row.sku,
    availableQuantity: row.available_quantity,
    unitPriceCents: row.unit_price_cents,
  };
}
