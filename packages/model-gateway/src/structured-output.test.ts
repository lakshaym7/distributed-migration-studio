import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseAndValidate, StructuredOutputError, toJsonSchema } from './structured-output.js';

const schema = z.object({ status: z.literal('ready'), provider: z.string() });

describe('toJsonSchema', () => {
  it('converts a Zod schema into a JSON Schema object', () => {
    const jsonSchema = toJsonSchema(schema, 'Example');
    expect(jsonSchema).toHaveProperty('$schema');
    expect(jsonSchema).toHaveProperty('definitions');
  });
});

describe('parseAndValidate', () => {
  it('returns the typed value when content is valid JSON matching the schema', () => {
    const result = parseAndValidate('{"status":"ready","provider":"ollama"}', schema);
    expect(result).toEqual({ status: 'ready', provider: 'ollama' });
  });

  it('throws a StructuredOutputError with kind "parse" for invalid JSON', () => {
    try {
      parseAndValidate('not json', schema);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(StructuredOutputError);
      expect((error as StructuredOutputError).kind).toBe('parse');
    }
  });

  it('throws a StructuredOutputError with kind "schema" for JSON that does not match', () => {
    try {
      parseAndValidate('{"status":"not-ready"}', schema);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(StructuredOutputError);
      expect((error as StructuredOutputError).kind).toBe('schema');
    }
  });

  it('never returns invalid unstructured content silently', () => {
    expect(() => parseAndValidate('ready', schema)).toThrow(StructuredOutputError);
  });
});
