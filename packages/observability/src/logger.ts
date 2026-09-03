import pino, { type Logger as PinoLogger } from 'pino';

export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

/**
 * Correlation fields threaded through logs so a single request, background
 * job run, or agent invocation can be traced across log lines and, later,
 * across spans once OpenTelemetry instrumentation is wired in.
 */
export interface CorrelationContext {
  requestId?: string;
  runId?: string;
  agentId?: string;
  operation?: string;
}

export interface CreateLoggerOptions {
  /** Service name, e.g. "api" or "worker". Included on every log line. */
  serviceName: string;
  level?: LogLevel;
}

export interface Logger {
  fatal(obj: Record<string, unknown> | string, msg?: string): void;
  error(obj: Record<string, unknown> | string, msg?: string): void;
  warn(obj: Record<string, unknown> | string, msg?: string): void;
  info(obj: Record<string, unknown> | string, msg?: string): void;
  debug(obj: Record<string, unknown> | string, msg?: string): void;
  trace(obj: Record<string, unknown> | string, msg?: string): void;
  /** Returns a child logger with the given correlation fields attached to every subsequent log line. */
  withCorrelation(context: CorrelationContext): Logger;
}

function wrap(pinoLogger: PinoLogger): Logger {
  return {
    fatal: (obj, msg) =>
      typeof obj === 'string' ? pinoLogger.fatal(obj) : pinoLogger.fatal(obj, msg),
    error: (obj, msg) =>
      typeof obj === 'string' ? pinoLogger.error(obj) : pinoLogger.error(obj, msg),
    warn: (obj, msg) =>
      typeof obj === 'string' ? pinoLogger.warn(obj) : pinoLogger.warn(obj, msg),
    info: (obj, msg) =>
      typeof obj === 'string' ? pinoLogger.info(obj) : pinoLogger.info(obj, msg),
    debug: (obj, msg) =>
      typeof obj === 'string' ? pinoLogger.debug(obj) : pinoLogger.debug(obj, msg),
    trace: (obj, msg) =>
      typeof obj === 'string' ? pinoLogger.trace(obj) : pinoLogger.trace(obj, msg),
    withCorrelation: (context) => wrap(pinoLogger.child(context)),
  };
}

/**
 * Creates a structured JSON logger. Kept intentionally thin (pino only, no
 * heavyweight observability framework) so it stays cheap to run everywhere
 * and easy to later bridge into OpenTelemetry log records.
 */
export function createLogger(options: CreateLoggerOptions): Logger {
  const pinoLogger = pino({
    name: options.serviceName,
    level: options.level ?? 'info',
    base: { service: options.serviceName },
    timestamp: pino.stdTimeFunctions.isoTime,
  });

  return wrap(pinoLogger);
}
