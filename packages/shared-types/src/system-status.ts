import { z } from 'zod';

/** Dependencies whose health feeds into overall system status. */
export const dependencyNameSchema = z.enum(['postgres', 'redis', 'nats']);
export type DependencyName = z.infer<typeof dependencyNameSchema>;

/**
 * Per-dependency health. "unavailable" means the check itself could not run
 * or timed out, as distinct from "unhealthy" (the check ran and reported a
 * failure). The frontend renders all three states distinctly.
 */
export const dependencyHealthStateSchema = z.enum(['healthy', 'unhealthy', 'unavailable']);
export type DependencyHealthState = z.infer<typeof dependencyHealthStateSchema>;

/** Overall system status, derived from the set of dependency checks. */
export const systemHealthStateSchema = z.enum(['healthy', 'degraded', 'unhealthy']);
export type SystemHealthState = z.infer<typeof systemHealthStateSchema>;

export const dependencyStatusSchema = z.object({
  name: dependencyNameSchema,
  status: dependencyHealthStateSchema,
  /** Round-trip latency of the health check, in milliseconds. Null when the check never completed. */
  latencyMs: z.number().nonnegative().nullable(),
  /** Sanitized, user-safe message. Never contains raw connection strings, stack traces, or credentials. */
  message: z.string().optional(),
});
export type DependencyStatus = z.infer<typeof dependencyStatusSchema>;

/**
 * Model provider readiness, reported alongside (not folded into) the
 * infrastructure dependency checks — a down Ollama doesn't mean Postgres is
 * down, and the two shapes carry different information (installed-model
 * status has no equivalent for a database).
 */
export const modelProviderStatusSchema = z.object({
  provider: z.string(),
  model: z.string(),
  reachable: z.boolean(),
  /** Null when reachability itself failed, so "not installed" is never confused with "unknown". */
  modelInstalled: z.boolean().nullable(),
  status: dependencyHealthStateSchema,
  latencyMs: z.number().nonnegative().nullable(),
  /** Sanitized, user-safe message. Never a raw connection error. */
  message: z.string().optional(),
});
export type ModelProviderStatus = z.infer<typeof modelProviderStatusSchema>;

/** Response contract for GET /api/v1/system/status, shared by apps/api and apps/web. */
export const systemStatusResponseSchema = z.object({
  status: systemHealthStateSchema,
  checkedAt: z.string().datetime(),
  dependencies: z.array(dependencyStatusSchema),
  /**
   * Optional so older fixtures/consumers of this schema stay valid — the
   * live API always populates it, but the overall `status` above is
   * deliberately derived from `dependencies` only (see
   * `deriveSystemHealthState`); model readiness is reported, not gated on.
   */
  model: modelProviderStatusSchema.optional(),
});
export type SystemStatusResponse = z.infer<typeof systemStatusResponseSchema>;

/**
 * Derives the overall status from individual dependency checks:
 * - healthy: every dependency is healthy
 * - unhealthy: every dependency is unhealthy or unavailable
 * - degraded: a mix of healthy and unhealthy/unavailable
 */
export function deriveSystemHealthState(dependencies: DependencyStatus[]): SystemHealthState {
  if (dependencies.length === 0) {
    return 'unhealthy';
  }

  const healthyCount = dependencies.filter((dep) => dep.status === 'healthy').length;

  if (healthyCount === dependencies.length) {
    return 'healthy';
  }
  if (healthyCount === 0) {
    return 'unhealthy';
  }
  return 'degraded';
}
