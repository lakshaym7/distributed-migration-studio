import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { FastifyOtelInstrumentation } from '@fastify/otel';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';

export interface StartTracingOptions {
  /** Shown as the service name on every span in Jaeger. */
  serviceName: string;
  /** Jaeger's OTLP HTTP receiver base URL, e.g. http://localhost:4318. */
  otlpEndpoint: string;
}

export interface TracingHandle {
  shutdown(): Promise<void>;
}

/**
 * Starts the real OpenTelemetry SDK: HTTP (core `http`/`https`), `fetch`
 * (Node's global `fetch` runs on `undici`, not core `http` — it needs its
 * own instrumentation), PostgreSQL, and Fastify auto-instrumentation,
 * exporting to Jaeger via OTLP/HTTP. Auto-instrumentation works by patching
 * modules at import time, so this must be called — and must finish
 * `sdk.start()` — before any service code imports those modules. The
 * established pattern: each service's entrypoint's *first* import is a
 * local `instrumentation.ts` that calls this function as a module-level
 * side effect.
 */
export function startTracing(options: StartTracingOptions): TracingHandle {
  const sdk = new NodeSDK({
    resource: resourceFromAttributes({ [ATTR_SERVICE_NAME]: options.serviceName }),
    traceExporter: new OTLPTraceExporter({ url: `${options.otlpEndpoint}/v1/traces` }),
    instrumentations: [
      new HttpInstrumentation(),
      new UndiciInstrumentation(),
      new PgInstrumentation(),
      new FastifyOtelInstrumentation(),
    ],
  });

  sdk.start();

  return {
    shutdown: () => sdk.shutdown(),
  };
}
