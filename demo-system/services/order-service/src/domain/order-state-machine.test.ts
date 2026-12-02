import { describe, expect, it } from 'vitest';
import { transition } from './order-state-machine.js';
import type { OrderState } from './order-state-machine.js';

describe('order state machine — legal transitions', () => {
  it('PENDING -> INVENTORY_RESERVED on InventoryReserved', () => {
    expect(transition('PENDING', { type: 'INVENTORY_RESERVED' })).toEqual({
      allowed: true,
      nextState: 'INVENTORY_RESERVED',
    });
  });

  it('PENDING -> FAILED(INSUFFICIENT_STOCK) on InventoryReservationFailed', () => {
    expect(
      transition('PENDING', { type: 'INVENTORY_RESERVATION_FAILED', reason: 'INSUFFICIENT_STOCK' }),
    ).toEqual({
      allowed: true,
      nextState: 'FAILED',
      failureReason: 'INSUFFICIENT_STOCK',
    });
  });

  it('PENDING -> FAILED(UNKNOWN_SKU) on InventoryReservationFailed', () => {
    expect(
      transition('PENDING', { type: 'INVENTORY_RESERVATION_FAILED', reason: 'UNKNOWN_SKU' }),
    ).toEqual({
      allowed: true,
      nextState: 'FAILED',
      failureReason: 'UNKNOWN_SKU',
    });
  });

  it('INVENTORY_RESERVED -> CONFIRMED on PaymentAuthorized', () => {
    expect(transition('INVENTORY_RESERVED', { type: 'PAYMENT_AUTHORIZED' })).toEqual({
      allowed: true,
      nextState: 'CONFIRMED',
    });
  });

  it('INVENTORY_RESERVED -> FAILED(PAYMENT_DECLINED) on PaymentFailed', () => {
    expect(transition('INVENTORY_RESERVED', { type: 'PAYMENT_FAILED' })).toEqual({
      allowed: true,
      nextState: 'FAILED',
      failureReason: 'PAYMENT_DECLINED',
    });
  });
});

describe('order state machine — illegal transitions are rejected, not corrupting state', () => {
  const terminalStates: OrderState[] = ['CONFIRMED', 'FAILED'];
  const allEvents: Array<Parameters<typeof transition>[1]> = [
    { type: 'INVENTORY_RESERVED' },
    { type: 'INVENTORY_RESERVATION_FAILED', reason: 'INSUFFICIENT_STOCK' },
    { type: 'PAYMENT_AUTHORIZED' },
    { type: 'PAYMENT_FAILED' },
  ];

  for (const state of terminalStates) {
    for (const event of allEvents) {
      it(`rejects ${event.type} from terminal state ${state}`, () => {
        expect(transition(state, event)).toEqual({ allowed: false });
      });
    }
  }

  it('rejects PaymentAuthorized from PENDING (payment cannot precede inventory reservation)', () => {
    expect(transition('PENDING', { type: 'PAYMENT_AUTHORIZED' })).toEqual({ allowed: false });
  });

  it('rejects PaymentFailed from PENDING', () => {
    expect(transition('PENDING', { type: 'PAYMENT_FAILED' })).toEqual({ allowed: false });
  });

  it('rejects a duplicate InventoryReserved once already INVENTORY_RESERVED (idempotent no-op, not a re-reservation)', () => {
    expect(transition('INVENTORY_RESERVED', { type: 'INVENTORY_RESERVED' })).toEqual({
      allowed: false,
    });
  });

  it('rejects InventoryReservationFailed once already INVENTORY_RESERVED (cannot go backward)', () => {
    expect(
      transition('INVENTORY_RESERVED', {
        type: 'INVENTORY_RESERVATION_FAILED',
        reason: 'INSUFFICIENT_STOCK',
      }),
    ).toEqual({ allowed: false });
  });
});
