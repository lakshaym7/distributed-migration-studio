import { describe, expect, it } from 'vitest';
import { FakeModelProvider } from './fake-provider.js';
import { ModelProviderError } from './types.js';
import type { ModelRequest, ModelResult } from './types.js';

function baseRequest(overrides: Partial<ModelRequest> = {}): ModelRequest {
  return {
    model: 'fake-model-1',
    messages: [{ role: 'user', content: 'hello' }],
    ...overrides,
  };
}

describe('FakeModelProvider', () => {
  it('never performs a network call and returns a deterministic default response', async () => {
    const provider = new FakeModelProvider();

    const result = await provider.generate(baseRequest());

    expect(result.provider).toBe('fake');
    expect(result.message.role).toBe('assistant');
    expect(result.message.content).toBe('Fake response to: hello');
    expect(result.finishReason).toBe('stop');
    expect(provider.callsMade).toBe(1);
  });

  it('returns queued responses in order and throws once exhausted', async () => {
    const canned: ModelResult = {
      id: 'r1',
      provider: 'fake',
      model: 'fake-model-1',
      message: { role: 'assistant', content: 'canned' },
      toolCalls: [],
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      finishReason: 'stop',
      latencyMs: 0,
    };
    const provider = new FakeModelProvider({ responses: [canned] });

    const first = await provider.generate(baseRequest());
    expect(first).toBe(canned);

    await expect(provider.generate(baseRequest())).rejects.toBeInstanceOf(ModelProviderError);
  });

  it('supports a responder function for request-dependent responses', async () => {
    const provider = new FakeModelProvider({
      responses: (request) => ({
        id: 'computed',
        provider: 'fake',
        model: request.model,
        message: { role: 'assistant', content: `echo:${request.messages[0]?.content}` },
        toolCalls: [],
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        finishReason: 'stop',
        latencyMs: 0,
      }),
    });

    const result = await provider.generate(
      baseRequest({ messages: [{ role: 'user', content: 'x' }] }),
    );
    expect(result.message.content).toBe('echo:x');
  });

  it('rejects immediately when the request signal is already aborted', async () => {
    const provider = new FakeModelProvider();
    const controller = new AbortController();
    controller.abort();

    await expect(
      provider.generate(baseRequest({ signal: controller.signal })),
    ).rejects.toMatchObject({
      code: 'cancelled',
    });
  });

  it('reports default capabilities and allows overrides', () => {
    const provider = new FakeModelProvider();
    expect(provider.capabilities).toEqual({
      streaming: false,
      toolCalls: true,
      structuredOutput: true,
    });

    const streamingProvider = new FakeModelProvider({ capabilities: { streaming: true } });
    expect(streamingProvider.capabilities.streaming).toBe(true);
  });
});
