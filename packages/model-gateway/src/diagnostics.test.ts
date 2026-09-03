import { describe, expect, it } from 'vitest';
import { buildDiagnosticRequest, diagnosticResponseSchema } from './diagnostics.js';

describe('buildDiagnosticRequest', () => {
  it('builds a fixed, minimal request for the given model and provider', () => {
    const request = buildDiagnosticRequest('qwen2.5-coder:3b', 'ollama');

    expect(request.model).toBe('qwen2.5-coder:3b');
    expect(request.responseFormat?.type).toBe('json_schema');
    expect(request.tools).toBeUndefined();
    expect(request.providerOptions).toBeUndefined();
    expect(request.temperature).toBe(0);
  });

  it('embeds the provider id in the user prompt so the model echoes it back', () => {
    const request = buildDiagnosticRequest('qwen2.5-coder:3b', 'ollama');
    const userMessage = request.messages.find((m) => m.role === 'user');
    expect(userMessage?.content).toContain('ollama');
  });
});

describe('diagnosticResponseSchema', () => {
  it('accepts the expected shape', () => {
    expect(
      diagnosticResponseSchema.safeParse({ status: 'ready', provider: 'ollama' }).success,
    ).toBe(true);
  });

  it('rejects any status other than "ready"', () => {
    expect(
      diagnosticResponseSchema.safeParse({ status: 'pending', provider: 'ollama' }).success,
    ).toBe(false);
  });
});
