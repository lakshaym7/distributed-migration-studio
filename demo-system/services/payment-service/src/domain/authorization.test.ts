import { describe, expect, it } from 'vitest';
import { decideAuthorization } from './authorization.js';

describe('decideAuthorization', () => {
  it('authorizes an order with no decline-triggering SKU', () => {
    expect(decideAuthorization([{ sku: 'SKU-001' }, { sku: 'SKU-002' }])).toEqual({
      status: 'AUTHORIZED',
    });
  });

  it('declines an order containing SKU-DECLINE', () => {
    expect(decideAuthorization([{ sku: 'SKU-001' }, { sku: 'SKU-DECLINE' }])).toEqual({
      status: 'DECLINED',
    });
  });

  it('is deterministic — the same input always yields the same decision', () => {
    const items = [{ sku: 'SKU-DECLINE' }];
    const first = decideAuthorization(items);
    const second = decideAuthorization(items);
    expect(first).toEqual(second);
  });

  it('authorizes an empty reservation list (no decline trigger present)', () => {
    expect(decideAuthorization([])).toEqual({ status: 'AUTHORIZED' });
  });
});
