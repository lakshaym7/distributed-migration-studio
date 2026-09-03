import { describe, expect, it } from 'vitest';
import { modelDiagnosticsResponseSchema } from './model-diagnostics.js';

describe('modelDiagnosticsResponseSchema', () => {
  it('accepts a successful diagnostic result', () => {
    const result = modelDiagnosticsResponseSchema.safeParse({
      ok: true,
      provider: 'ollama',
      model: 'qwen2.5-coder:3b',
      latencyMs: 842.5,
      checkedAt: new Date().toISOString(),
      result: { status: 'ready', provider: 'ollama' },
    });

    expect(result.success).toBe(true);
  });

  it('accepts a failed diagnostic result with a sanitized error', () => {
    const result = modelDiagnosticsResponseSchema.safeParse({
      ok: false,
      provider: 'ollama',
      model: 'qwen2.5-coder:3b',
      latencyMs: null,
      checkedAt: new Date().toISOString(),
      error: { code: 'provider_unavailable', message: 'Could not reach the Ollama service' },
    });

    expect(result.success).toBe(true);
  });

  it('rejects a response missing checkedAt', () => {
    const result = modelDiagnosticsResponseSchema.safeParse({
      ok: true,
      provider: 'ollama',
      model: 'qwen2.5-coder:3b',
      latencyMs: 10,
    });

    expect(result.success).toBe(false);
  });
});
