import { describe, expect, it } from 'vitest';
import { FakeModelProvider } from './fake-provider.js';
import { ModelProviderError, serializeModelProviderError } from './types.js';
import type { ModelProvider, ModelRequest, ModelStreamEvent } from './types.js';

/**
 * These tests exercise the ModelProvider contract itself (using
 * FakeModelProvider as the only implementation available in this
 * milestone), not FakeModelProvider-specific behavior. Any future real
 * provider (Anthropic, Bedrock, Ollama) should satisfy the same shape.
 */
function assertSatisfiesModelProviderContract(provider: ModelProvider): void {
  expect(typeof provider.providerId).toBe('string');
  expect(provider.providerId.length).toBeGreaterThan(0);
  expect(typeof provider.capabilities.streaming).toBe('boolean');
  expect(typeof provider.capabilities.toolCalls).toBe('boolean');
  expect(typeof provider.capabilities.structuredOutput).toBe('boolean');
  expect(typeof provider.generate).toBe('function');
  expect(typeof provider.generateStream).toBe('function');
}

describe('ModelProvider contract', () => {
  it('FakeModelProvider satisfies the ModelProvider shape', () => {
    assertSatisfiesModelProviderContract(new FakeModelProvider());
  });

  it('generate() results report identity, usage, and latency fields', async () => {
    const provider: ModelProvider = new FakeModelProvider();
    const request: ModelRequest = {
      model: 'fake-model-1',
      messages: [{ role: 'user', content: 'ping' }],
      metadata: { requestId: 'req-123', operation: 'contract-test' },
    };

    const result = await provider.generate(request);

    expect(result.provider).toBe(provider.providerId);
    expect(result.model).toBe(request.model);
    expect(typeof result.usage.inputTokens).toBe('number');
    expect(typeof result.usage.outputTokens).toBe('number');
    expect(typeof result.usage.totalTokens).toBe('number');
    expect(typeof result.latencyMs).toBe('number');
  });

  it('ModelProviderError carries a provider, a stable code, and a retryable flag', () => {
    const error = new ModelProviderError({
      provider: 'fake',
      code: 'rate_limited',
      message: 'too many requests',
      retryable: true,
    });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ModelProviderError');
    expect(error.provider).toBe('fake');
    expect(error.code).toBe('rate_limited');
    expect(error.retryable).toBe(true);
  });

  it('ModelProviderError defaults retryable to false when omitted', () => {
    const error = new ModelProviderError({
      provider: 'fake',
      code: 'unknown',
      message: 'boom',
    });

    expect(error.retryable).toBe(false);
  });

  it('serializeModelProviderError produces a plain, JSON-safe object', () => {
    const error = new ModelProviderError({
      provider: 'ollama',
      code: 'model_not_found',
      message: 'Model "x" is not installed',
      retryable: false,
    });

    const serialized = serializeModelProviderError(error);
    expect(serialized).toEqual({
      provider: 'ollama',
      code: 'model_not_found',
      message: 'Model "x" is not installed',
      retryable: false,
    });
    expect(JSON.stringify(serialized)).toContain('model_not_found');
  });

  it('generateStream() yields a "start" event before any other event', async () => {
    const provider: ModelProvider = new FakeModelProvider();
    const events: ModelStreamEvent[] = [];
    for await (const event of provider.generateStream({
      model: 'fake-model-1',
      messages: [{ role: 'user', content: 'ping' }],
    })) {
      events.push(event);
    }

    expect(events[0]?.type).toBe('start');
  });
});
