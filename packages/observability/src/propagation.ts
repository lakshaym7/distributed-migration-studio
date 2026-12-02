import { ROOT_CONTEXT, context } from '@opentelemetry/api';
import type { Context } from '@opentelemetry/api';
import { W3CTraceContextPropagator } from '@opentelemetry/core';

/**
 * W3C trace context propagation for the one hop auto-instrumentation
 * cannot see: publishing to / consuming from NATS. HTTP client and server
 * spans are propagated automatically by the HTTP/undici instrumentation;
 * this covers the event envelope's `traceparent` field instead, so a single
 * order's trace stays connected across every service it passes through.
 *
 * Uses an explicit `W3CTraceContextPropagator` instance rather than the
 * OTel API's global propagator, so this works correctly (and is unit
 * testable) independent of whether `startTracing()` has registered a
 * global one yet.
 */
const propagator = new W3CTraceContextPropagator();

/** The current active span's context, formatted as a W3C traceparent string — store this on an outbox row / event envelope when publishing. Undefined if there is no active span. */
export function currentTraceparent(): string | undefined {
  const carrier: Record<string, string> = {};
  propagator.inject(context.active(), carrier, {
    set: (c, key, value) => {
      c[key] = value;
    },
  });
  return carrier.traceparent;
}

/** Builds a Context from a traceparent string read off a consumed event, so a new span started `context.with(...)` this context becomes a child of the producer's span. Falls back to the active context if traceparent is absent/malformed. */
export function contextFromTraceparent(traceparent: string | undefined): Context {
  if (!traceparent) return context.active();
  return propagator.extract(
    ROOT_CONTEXT,
    { traceparent },
    {
      get: (carrier, key) => (carrier as Record<string, string>)[key],
      keys: (carrier) => Object.keys(carrier as Record<string, string>),
    },
  );
}

export { context };
