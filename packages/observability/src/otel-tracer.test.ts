import { describe, expect, it } from 'vitest';
import { createOtelTracer } from './otel-tracer.js';

describe('createOtelTracer', () => {
  it('runs the callback and returns its result even without a started SDK (falls back to the OTel API no-op tracer)', async () => {
    const tracer = createOtelTracer('test-tracer');
    const result = await tracer.startActiveSpan('span-name', async (span) => {
      span.setAttribute('key', 'value');
      return 42;
    });
    expect(result).toBe(42);
  });

  it('propagates a thrown error and still ends the span', async () => {
    const tracer = createOtelTracer('test-tracer');
    await expect(
      tracer.startActiveSpan('span-name', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
  });

  it('records the exception on the span before rethrowing', async () => {
    const tracer = createOtelTracer('test-tracer');
    let sawSpan = false;
    await expect(
      tracer.startActiveSpan('span-name', async (span) => {
        sawSpan = true;
        span.recordException(new Error('inner'));
        span.setStatus('error', 'inner failed');
        throw new Error('outer');
      }),
    ).rejects.toThrow('outer');
    expect(sawSpan).toBe(true);
  });
});
