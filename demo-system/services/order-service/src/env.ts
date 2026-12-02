import { z } from 'zod';
import { ConfigValidationError } from '@dms/config';

/**
 * order-service-specific configuration beyond the generic
 * `loadDemoServiceEnv` shape (host/port/db/nats/otel) — this is the
 * "documented application-specific configuration adapter" CLAUDE.md allows
 * alongside packages/config, kept intentionally tiny (one extra concern:
 * where to reach user-service for the synchronous customer check).
 */
const orderServiceExtrasSchema = z.object({
  USER_SERVICE_BASE_URL: z.string().url().default('http://localhost:4001'),
  USER_SERVICE_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),
});

export function loadOrderServiceExtras(env: NodeJS.ProcessEnv = process.env) {
  const result = orderServiceExtrasSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigValidationError('order-service', result.error);
  }
  return result.data;
}
