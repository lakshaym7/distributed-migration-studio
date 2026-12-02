import { SpanStatusCode, trace } from '@opentelemetry/api';
import type { Tracer as OtelApiTracer, Span as OtelApiSpan } from '@opentelemetry/api';
import type { Span, SpanAttributeValue, Tracer } from './tracing.js';

class OtelSpanAdapter implements Span {
  constructor(private readonly span: OtelApiSpan) {}

  setAttribute(key: string, value: SpanAttributeValue): void {
    this.span.setAttribute(key, value);
  }

  setStatus(status: 'ok' | 'error', message?: string): void {
    this.span.setStatus({
      code: status === 'ok' ? SpanStatusCode.OK : SpanStatusCode.ERROR,
      message,
    });
  }

  recordException(error: unknown): void {
    this.span.recordException(error instanceof Error ? error : String(error));
  }

  end(): void {
    this.span.end();
  }
}

class OtelTracerAdapter implements Tracer {
  constructor(private readonly tracer: OtelApiTracer) {}

  async startActiveSpan<T>(name: string, fn: (span: Span) => Promise<T> | T): Promise<T> {
    return this.tracer.startActiveSpan(name, async (otelSpan) => {
      const span = new OtelSpanAdapter(otelSpan);
      try {
        const result = await fn(span);
        span.setStatus('ok');
        return result;
      } catch (error) {
        span.recordException(error);
        span.setStatus('error', error instanceof Error ? error.message : String(error));
        throw error;
      } finally {
        span.end();
      }
    });
  }
}

/**
 * Returns a `Tracer` backed by the real OpenTelemetry SDK — spans it
 * creates are real, exported spans, nested correctly under whatever span
 * is active when `startActiveSpan` is called (including a span created by
 * auto-instrumentation, e.g. the current HTTP request). Requires
 * `startTracing()` to have been called first; if it hasn't, this still
 * works but produces a no-op tracer per the OTel API's own default.
 */
export function createOtelTracer(name: string): Tracer {
  return new OtelTracerAdapter(trace.getTracer(name));
}
