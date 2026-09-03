/**
 * Minimal, OpenTelemetry-shaped tracing seam.
 *
 * This intentionally mirrors the OTel `Tracer`/`Span` naming and shape
 * (name, attributes, start/end, status) without depending on the
 * `@opentelemetry/*` packages. That keeps this package lightweight now while
 * making a future swap to a real OTel SDK-backed Tracer a matter of adding
 * an adapter that satisfies these same interfaces — call sites do not
 * change. Until that adapter exists, `createNoopTracer` is the only
 * implementation and spans are inert.
 */

export type SpanAttributeValue = string | number | boolean;

export interface Span {
  setAttribute(key: string, value: SpanAttributeValue): void;
  setStatus(status: 'ok' | 'error', message?: string): void;
  recordException(error: unknown): void;
  end(): void;
}

export interface Tracer {
  /**
   * Starts a span, runs `fn` with it, and ends the span when `fn` settles.
   * Mirrors the common `startActiveSpan` ergonomics of the OTel API.
   */
  startActiveSpan<T>(name: string, fn: (span: Span) => Promise<T> | T): Promise<T>;
}

class NoopSpan implements Span {
  setAttribute(): void {
    // no-op until a real tracer is wired in
  }
  setStatus(): void {
    // no-op until a real tracer is wired in
  }
  recordException(): void {
    // no-op until a real tracer is wired in
  }
  end(): void {
    // no-op until a real tracer is wired in
  }
}

class NoopTracer implements Tracer {
  async startActiveSpan<T>(_name: string, fn: (span: Span) => Promise<T> | T): Promise<T> {
    return fn(new NoopSpan());
  }
}

/** Returns a Tracer that performs no actual tracing. Safe default for Milestone 1. */
export function createNoopTracer(): Tracer {
  return new NoopTracer();
}
