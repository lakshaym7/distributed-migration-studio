import type { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

/** Converts a Zod schema into the plain JSON Schema object providers expect in `ResponseFormat`. */
export function toJsonSchema(schema: z.ZodTypeAny, name?: string): Record<string, unknown> {
  return zodToJsonSchema(schema, name) as Record<string, unknown>;
}

/**
 * Parses `content` as JSON and validates it against `schema`. Throws neither
 * a raw `SyntaxError` nor a raw Zod error — callers (the Gateway) wrap this
 * in a typed `ModelProviderError` so every structured-output failure looks
 * the same to consumers regardless of whether the model produced invalid
 * JSON or well-formed JSON that just didn't match the shape.
 */
export function parseAndValidate<T>(content: string, schema: z.ZodType<T>): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (cause) {
    throw new StructuredOutputError('parse', 'Response was not valid JSON', cause);
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new StructuredOutputError(
      'schema',
      'Response did not match the expected schema',
      result.error,
    );
  }
  return result.data;
}

export class StructuredOutputError extends Error {
  readonly kind: 'parse' | 'schema';

  constructor(kind: 'parse' | 'schema', message: string, cause: unknown) {
    super(message, { cause });
    this.name = 'StructuredOutputError';
    this.kind = kind;
  }
}
