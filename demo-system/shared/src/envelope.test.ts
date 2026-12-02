import { describe, expect, it } from 'vitest';
import { buildEnvelope, EventValidationError, validateEnvelope } from './envelope.js';

function validUserCreated() {
  return buildEnvelope({
    eventId: crypto.randomUUID(),
    eventType: 'UserCreated',
    eventVersion: 1,
    aggregateId: crypto.randomUUID(),
    correlationId: crypto.randomUUID(),
    producer: 'user-service',
    payload: {
      userId: crypto.randomUUID(),
      customerId: crypto.randomUUID(),
      name: 'Ada Lovelace',
      email: 'ada@example.com',
    },
  });
}

describe('validateEnvelope', () => {
  it('accepts a well-formed UserCreated.v1 envelope', () => {
    const envelope = validUserCreated();
    expect(() => validateEnvelope(envelope)).not.toThrow();
  });

  it('accepts a well-formed OrderCreated.v1 envelope', () => {
    const envelope = buildEnvelope({
      eventId: crypto.randomUUID(),
      eventType: 'OrderCreated',
      eventVersion: 1,
      aggregateId: crypto.randomUUID(),
      correlationId: crypto.randomUUID(),
      producer: 'order-service',
      payload: {
        orderId: crypto.randomUUID(),
        customerId: crypto.randomUUID(),
        items: [{ sku: 'SKU-001', quantity: 2 }],
        idempotencyKey: 'key-1',
      },
    });
    expect(() => validateEnvelope(envelope)).not.toThrow();
  });

  it('rejects an envelope missing a required envelope field', () => {
    const envelope = validUserCreated() as Record<string, unknown>;
    delete envelope.correlationId;
    expect(() => validateEnvelope(envelope)).toThrow(EventValidationError);
  });

  it('rejects an envelope with a payload missing a required field', () => {
    const envelope = validUserCreated();
    // @ts-expect-error intentionally malformed for the test
    delete envelope.payload.email;
    expect(() => validateEnvelope(envelope)).toThrow(EventValidationError);
  });

  it('rejects an envelope with an extra, undeclared payload field', () => {
    const envelope = validUserCreated() as unknown as { payload: Record<string, unknown> };
    envelope.payload.unexpectedField = 'nope';
    expect(() => validateEnvelope(envelope)).toThrow(EventValidationError);
  });

  it('rejects a payload with the wrong producer for its eventType', () => {
    const envelope = validUserCreated() as Record<string, unknown>;
    envelope.producer = 'order-service';
    expect(() => validateEnvelope(envelope)).toThrow(EventValidationError);
  });

  it('rejects an unknown eventType/eventVersion combination with a clear message, not a crash', () => {
    const envelope = { ...validUserCreated(), eventType: 'SomethingMadeUp', eventVersion: 99 };
    expect(() => validateEnvelope(envelope)).toThrow(/no contract found/);
  });

  it('rejects a completely malformed (non-object) value safely', () => {
    expect(() => validateEnvelope('not an object')).toThrow(EventValidationError);
    expect(() => validateEnvelope(null)).toThrow(EventValidationError);
    expect(() => validateEnvelope(undefined)).toThrow(EventValidationError);
  });

  it('carries readable, per-field issues on the thrown error', () => {
    const envelope = validUserCreated() as Record<string, unknown>;
    delete envelope.correlationId;
    try {
      validateEnvelope(envelope);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EventValidationError);
      expect((error as EventValidationError).issues.length).toBeGreaterThan(0);
    }
  });
});

describe('buildEnvelope', () => {
  it('defaults occurredAt to an ISO timestamp when not supplied', () => {
    const envelope = validUserCreated();
    expect(() => new Date(envelope.occurredAt).toISOString()).not.toThrow();
  });

  it('omits causationId/traceparent entirely when not supplied, rather than setting them to undefined', () => {
    const envelope = validUserCreated();
    expect('causationId' in envelope).toBe(false);
    expect('traceparent' in envelope).toBe(false);
  });
});
