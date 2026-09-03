import { z } from 'zod';

/**
 * Response contract for POST /api/v1/model/diagnostics. This is the outer
 * envelope the API returns — distinct from the tiny structured object the
 * model itself is asked to produce (`{status:'ready',provider:...}`, see
 * `@dms/model-gateway`'s `diagnosticResponseSchema`), which is an
 * implementation detail of the diagnostic prompt, not part of this contract.
 */
export const modelDiagnosticsResponseSchema = z.object({
  ok: z.boolean(),
  provider: z.string(),
  model: z.string(),
  latencyMs: z.number().nonnegative().nullable(),
  checkedAt: z.string().datetime(),
  /** Present only when ok is true. */
  result: z.object({ status: z.literal('ready'), provider: z.string() }).optional(),
  /** Present only when ok is false. Sanitized — never a raw error/stack. */
  error: z.object({ code: z.string(), message: z.string() }).optional(),
});
export type ModelDiagnosticsResponse = z.infer<typeof modelDiagnosticsResponseSchema>;
