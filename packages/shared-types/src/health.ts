import { z } from 'zod';
import { dependencyStatusSchema } from './system-status.js';

/** Response contract for GET /health/live. Process-only, no dependency checks. */
export const livenessResponseSchema = z.object({
  status: z.literal('ok'),
  uptimeSeconds: z.number().nonnegative(),
});
export type LivenessResponse = z.infer<typeof livenessResponseSchema>;

/** Response contract for GET /health/ready. */
export const readinessResponseSchema = z.object({
  ready: z.boolean(),
  checkedAt: z.string().datetime(),
  checks: z.array(dependencyStatusSchema),
});
export type ReadinessResponse = z.infer<typeof readinessResponseSchema>;
