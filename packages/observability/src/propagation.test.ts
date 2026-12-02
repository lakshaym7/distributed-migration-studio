import { describe, expect, it } from 'vitest';
import { context, trace } from '@opentelemetry/api';
import { contextFromTraceparent, currentTraceparent } from './propagation.js';

describe('currentTraceparent', () => {
  it('returns undefined when there is no active span context', () => {
    expect(currentTraceparent()).toBeUndefined();
  });
});

describe('contextFromTraceparent', () => {
  it('falls back to the active context when traceparent is undefined', () => {
    const result = contextFromTraceparent(undefined);
    expect(result).toBe(context.active());
  });

  it('falls back to the active context when traceparent is malformed', () => {
    const result = contextFromTraceparent('not-a-traceparent');
    // Malformed input should not throw; extraction just yields no span context.
    expect(trace.getSpanContext(result)).toBeUndefined();
  });

  it('extracts a valid W3C traceparent into a span context with the same trace id', () => {
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const spanId = '00f067aa0ba902b7';
    const traceparent = `00-${traceId}-${spanId}-01`;

    const result = contextFromTraceparent(traceparent);
    const spanContext = trace.getSpanContext(result);

    expect(spanContext?.traceId).toBe(traceId);
    expect(spanContext?.spanId).toBe(spanId);
  });
});
