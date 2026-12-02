import { describe, expect, it } from 'vitest';
import { hashRequest } from './idempotency.js';

describe('hashRequest', () => {
  it('produces the same hash for the same logical request', () => {
    const request = { customerId: 'c1', items: [{ sku: 'A', quantity: 1 }] };
    expect(hashRequest(request)).toBe(hashRequest(request));
  });

  it('is independent of item order', () => {
    const a = {
      customerId: 'c1',
      items: [
        { sku: 'A', quantity: 1 },
        { sku: 'B', quantity: 2 },
      ],
    };
    const b = {
      customerId: 'c1',
      items: [
        { sku: 'B', quantity: 2 },
        { sku: 'A', quantity: 1 },
      ],
    };
    expect(hashRequest(a)).toBe(hashRequest(b));
  });

  it('differs when the customer differs', () => {
    const a = { customerId: 'c1', items: [{ sku: 'A', quantity: 1 }] };
    const b = { customerId: 'c2', items: [{ sku: 'A', quantity: 1 }] };
    expect(hashRequest(a)).not.toBe(hashRequest(b));
  });

  it('differs when the quantity differs', () => {
    const a = { customerId: 'c1', items: [{ sku: 'A', quantity: 1 }] };
    const b = { customerId: 'c1', items: [{ sku: 'A', quantity: 2 }] };
    expect(hashRequest(a)).not.toBe(hashRequest(b));
  });

  it('differs when the item set differs', () => {
    const a = { customerId: 'c1', items: [{ sku: 'A', quantity: 1 }] };
    const b = { customerId: 'c1', items: [{ sku: 'B', quantity: 1 }] };
    expect(hashRequest(a)).not.toBe(hashRequest(b));
  });
});
