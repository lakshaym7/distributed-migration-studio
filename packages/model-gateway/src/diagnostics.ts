import { z } from 'zod';
import { toJsonSchema } from './structured-output.js';
import type { ModelRequest } from './types.js';

/**
 * The fixed, harmless structured response every diagnostic run asks for.
 * Deliberately trivial — this exists to prove the transport, timeout, and
 * structured-output pipeline work end to end, not to evaluate model quality.
 */
export const diagnosticResponseSchema = z.object({
  status: z.literal('ready'),
  provider: z.string(),
});
export type DiagnosticResponse = z.infer<typeof diagnosticResponseSchema>;

const DIAGNOSTIC_JSON_SCHEMA = toJsonSchema(diagnosticResponseSchema, 'DiagnosticResponse');

/**
 * Builds the one, server-defined diagnostic request. Callers (the API route,
 * `model:smoke`) may not supply their own prompt, schema, or options — this
 * is the only request this path is allowed to send.
 */
export function buildDiagnosticRequest(model: string, providerId: string): ModelRequest {
  return {
    model,
    messages: [
      {
        role: 'system',
        content:
          'You respond only with a single JSON object matching the given schema. No prose, no markdown.',
      },
      {
        role: 'user',
        content: `Reply with status "ready" and provider "${providerId}".`,
      },
    ],
    responseFormat: { type: 'json_schema', schema: DIAGNOSTIC_JSON_SCHEMA },
    maxOutputTokens: 64,
    temperature: 0,
  };
}
