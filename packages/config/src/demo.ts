import { z } from 'zod';
import { ConfigValidationError } from './errors.js';
import { logLevelSchema, nodeEnvSchema } from './schemas.js';

type LogLevel = z.infer<typeof logLevelSchema>;

const portSchema = z.coerce.number().int().min(1).max(65535);

/**
 * Normalized, prefix-free configuration every demo-system service reads.
 * Every service shares one root `.env` (same convention as apps/api), so
 * each service's own variables are namespaced by a prefix
 * (e.g. `ORDER_SERVICE_DB_NAME`) to avoid collisions — this loader hides
 * that prefix from calling code.
 */
export interface DemoServiceEnv {
  nodeEnv: 'development' | 'test' | 'production';
  logLevel: LogLevel;
  host: string;
  port: number;
  db: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
  };
  natsUrl: string;
  otelExporterOtlpEndpoint: string;
  healthCheckTimeoutMs: number;
}

function buildSchema(prefix: string, defaultPort: number) {
  return z.object({
    NODE_ENV: nodeEnvSchema,
    LOG_LEVEL: logLevelSchema,
    [`${prefix}_HOST`]: z.string().min(1).default('0.0.0.0'),
    [`${prefix}_PORT`]: portSchema.default(defaultPort),
    [`${prefix}_DB_HOST`]: z.string().min(1).default('localhost'),
    [`${prefix}_DB_PORT`]: portSchema.default(5433),
    [`${prefix}_DB_NAME`]: z.string().min(1),
    [`${prefix}_DB_USER`]: z.string().min(1),
    [`${prefix}_DB_PASSWORD`]: z.string().min(1),
    NATS_URL: z.string().url().default('nats://localhost:4222'),
    OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().default('http://localhost:4318'),
    HEALTH_CHECK_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),
  });
}

/**
 * Loads and validates one demo service's environment. `prefix` must be
 * SCREAMING_SNAKE_CASE (e.g. `ORDER_SERVICE`) and match the variable names
 * in `.env.example`. Throws a readable `ConfigValidationError` naming every
 * invalid/missing field, same as the platform's `load*Env` functions.
 */
export function loadDemoServiceEnv(
  serviceName: string,
  prefix: string,
  defaultPort: number,
  env: NodeJS.ProcessEnv = process.env,
): DemoServiceEnv {
  const schema = buildSchema(prefix, defaultPort);
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new ConfigValidationError(serviceName, result.error);
  }

  const data = result.data as Record<string, unknown>;
  return {
    nodeEnv: data.NODE_ENV as DemoServiceEnv['nodeEnv'],
    logLevel: data.LOG_LEVEL as LogLevel,
    host: data[`${prefix}_HOST`] as string,
    port: data[`${prefix}_PORT`] as number,
    db: {
      host: data[`${prefix}_DB_HOST`] as string,
      port: data[`${prefix}_DB_PORT`] as number,
      database: data[`${prefix}_DB_NAME`] as string,
      user: data[`${prefix}_DB_USER`] as string,
      password: data[`${prefix}_DB_PASSWORD`] as string,
    },
    natsUrl: data.NATS_URL as string,
    otelExporterOtlpEndpoint: data.OTEL_EXPORTER_OTLP_ENDPOINT as string,
    healthCheckTimeoutMs: data.HEALTH_CHECK_TIMEOUT_MS as number,
  };
}
