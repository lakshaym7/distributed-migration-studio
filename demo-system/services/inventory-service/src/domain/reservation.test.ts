import { describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { reserveItems } from './reservation.js';

/** Scripts a fake PoolClient's .query() calls in order — no real DB. */
function scriptedClient(responses: Array<{ rows: unknown[]; rowCount: number }>): PoolClient {
  let call = 0;
  const query = vi.fn(async () => {
    const response = responses[call];
    call += 1;
    return response;
  });
  return { query } as unknown as PoolClient;
}

describe('reserveItems', () => {
  it('reserves a single item successfully and computes the total', async () => {
    const client = scriptedClient([
      { rows: [{ available_quantity: 5, unit_price_cents: 1000 }], rowCount: 1 }, // SELECT FOR UPDATE
      { rows: [], rowCount: 1 }, // UPDATE
      { rows: [], rowCount: 1 }, // INSERT reservation
    ]);

    const result = await reserveItems(client, 'order-1', [{ sku: 'SKU-001', quantity: 2 }]);

    expect(result).toEqual({
      success: true,
      reservations: [{ sku: 'SKU-001', quantity: 2, unitPriceCents: 1000 }],
      totalAmountCents: 2000,
    });
  });

  it('reserves multiple items and sums their totals', async () => {
    const client = scriptedClient([
      { rows: [{ available_quantity: 5, unit_price_cents: 1000 }], rowCount: 1 },
      { rows: [], rowCount: 1 },
      { rows: [], rowCount: 1 },
      { rows: [{ available_quantity: 10, unit_price_cents: 500 }], rowCount: 1 },
      { rows: [], rowCount: 1 },
      { rows: [], rowCount: 1 },
    ]);

    const result = await reserveItems(client, 'order-1', [
      { sku: 'SKU-001', quantity: 2 },
      { sku: 'SKU-002', quantity: 3 },
    ]);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.totalAmountCents).toBe(2000 + 1500);
    }
  });

  it('fails with UNKNOWN_SKU when the product does not exist, without attempting an update', async () => {
    const client = scriptedClient([{ rows: [], rowCount: 0 }]);
    const query = client.query as unknown as ReturnType<typeof vi.fn>;

    const result = await reserveItems(client, 'order-1', [{ sku: 'SKU-MISSING', quantity: 1 }]);

    expect(result).toEqual({ success: false, reason: 'UNKNOWN_SKU', sku: 'SKU-MISSING' });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('fails with INSUFFICIENT_STOCK when requested quantity exceeds available, without attempting an update', async () => {
    const client = scriptedClient([
      { rows: [{ available_quantity: 1, unit_price_cents: 1000 }], rowCount: 1 },
    ]);
    const query = client.query as unknown as ReturnType<typeof vi.fn>;

    const result = await reserveItems(client, 'order-1', [{ sku: 'SKU-001', quantity: 5 }]);

    expect(result).toEqual({ success: false, reason: 'INSUFFICIENT_STOCK', sku: 'SKU-001' });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('fails on the second item when the first succeeded, so the caller can roll back both', async () => {
    const client = scriptedClient([
      { rows: [{ available_quantity: 5, unit_price_cents: 1000 }], rowCount: 1 }, // item 1 select
      { rows: [], rowCount: 1 }, // item 1 update
      { rows: [], rowCount: 1 }, // item 1 insert
      { rows: [], rowCount: 0 }, // item 2 select — not found
    ]);

    const result = await reserveItems(client, 'order-1', [
      { sku: 'SKU-001', quantity: 1 },
      { sku: 'SKU-MISSING', quantity: 1 },
    ]);

    expect(result).toEqual({ success: false, reason: 'UNKNOWN_SKU', sku: 'SKU-MISSING' });
  });

  it('treats a concurrently-raced UPDATE (rowCount 0 despite the row lock) as INSUFFICIENT_STOCK, never negative stock', async () => {
    const client = scriptedClient([
      { rows: [{ available_quantity: 5, unit_price_cents: 1000 }], rowCount: 1 },
      { rows: [], rowCount: 0 }, // UPDATE matched nothing
    ]);

    const result = await reserveItems(client, 'order-1', [{ sku: 'SKU-001', quantity: 2 }]);

    expect(result).toEqual({ success: false, reason: 'INSUFFICIENT_STOCK', sku: 'SKU-001' });
  });
});
