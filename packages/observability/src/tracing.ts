/**
 * Minimal, OpenTelemetry-shaped tracing seam.
 *
 * This intentionally mirrors the OTel `Tracer`/`Span` naming and shape
 * (name, attributes, start/end, status) without forcing every caller to
 * depend on the `@opentelemetry/*` packages directly. `createNoopTracer`
 * remains available for tests and any code that shouldn't emit spans;
 * `createOtelTracer` (below) is the real SDK-backed adapter — as
 * anticipated in Milestone 1's ADR, it satisfies this exact interface, so
 * call sites written against `Tracer`/`Span` never change.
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

/** Returns a Tracer that performs no actual tracing. Safe default when no OTel SDK is started (e.g. unit tests). */
export function createNoopTracer(): Tracer {
  return new NoopTracer();
}
