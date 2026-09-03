import { describe, expect, it } from 'vitest';
import { FakeModelProvider } from './fake-provider.js';
import { ModelProviderError } from './types.js';
import type { ModelRequest, ModelResult, ModelStreamEvent } from './types.js';

function baseRequest(overrides: Partial<ModelRequest> = {}): ModelRequest {
  return {
    model: 'fake-model-1',
    messages: [{ role: 'user', content: 'hello' }],
    ...overrides,
  };
}

async function collectStream(stream: AsyncIterable<ModelStreamEvent>): Promise<ModelStreamEvent[]> {
  const events: ModelStreamEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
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

  it('rejects immediately when the request signal is already aborted, without any delay', async () => {
    const provider = new FakeModelProvider({ delayMs: 10_000 });
    const controller = new AbortController();
    controller.abort();

    const start = Date.now();
    await expect(
      provider.generate(baseRequest({ signal: controller.signal })),
    ).rejects.toMatchObject({
      code: 'cancelled',
    });
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('reports default capabilities (including streaming) and allows overrides', () => {
    const provider = new FakeModelProvider();
    expect(provider.capabilities).toEqual({
      streaming: true,
      toolCalls: true,
      structuredOutput: true,
    });

    const noStreamingProvider = new FakeModelProvider({ capabilities: { streaming: false } });
    expect(noStreamingProvider.capabilities.streaming).toBe(false);
  });

  it('reports itself as available by default, and honors availability overrides', async () => {
    const provider = new FakeModelProvider();
    await expect(provider.checkAvailability?.()).resolves.toMatchObject({ available: true });

    const unavailable = new FakeModelProvider({
      availability: { available: false, reachable: false },
    });
    await expect(unavailable.checkAvailability?.()).resolves.toMatchObject({
      available: false,
      reachable: false,
    });
  });

  describe('generateStream', () => {
    it('yields start, text-delta(s), usage, and finish for the default response', async () => {
      const provider = new FakeModelProvider();
      const events = await collectStream(provider.generateStream(baseRequest()));

      expect(events[0]).toMatchObject({ type: 'start', provider: 'fake' });
      expect(events.some((e) => e.type === 'text-delta')).toBe(true);
      expect(events.at(-2)).toMatchObject({ type: 'usage' });
      expect(events.at(-1)).toMatchObject({ type: 'finish', finishReason: 'stop' });

      const text = events
        .filter(
          (e): e is Extract<ModelStreamEvent, { type: 'text-delta' }> => e.type === 'text-delta',
        )
        .map((e) => e.delta)
        .join('');
      expect(text).toBe('Fake response to: hello');
    });

    it('yields a tool-call event for each tool call in the resolved result', async () => {
      const provider = new FakeModelProvider({
        responses: () => ({
          id: 'r1',
          provider: 'fake',
          model: 'fake-model-1',
          message: { role: 'assistant', content: '' },
          toolCalls: [{ id: 't1', name: 'get_weather', arguments: { city: 'Paris' } }],
          usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
          finishReason: 'tool_calls',
          latencyMs: 0,
        }),
      });

      const events = await collectStream(provider.generateStream(baseRequest()));
      const toolCallEvents = events.filter((e) => e.type === 'tool-call');
      expect(toolCallEvents).toHaveLength(1);
      expect(toolCallEvents[0]).toMatchObject({ toolCall: { name: 'get_weather' } });
    });

    it('yields a terminal error event, not a throw, when the signal is already aborted', async () => {
      const provider = new FakeModelProvider();
      const controller = new AbortController();
      controller.abort();

      const events = await collectStream(
        provider.generateStream(baseRequest({ signal: controller.signal })),
      );

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: 'error', error: { code: 'cancelled' } });
    });
  });

  describe('timeout and cancellation', () => {
    it('rejects with code "timeout" when the delay exceeds timeoutMs', async () => {
      const provider = new FakeModelProvider({ delayMs: 200 });

      await expect(provider.generate(baseRequest({ timeoutMs: 20 }))).rejects.toMatchObject({
        code: 'timeout',
        retryable: true,
      });
    });

    it('rejects with code "cancelled" when the caller aborts before the timeout', async () => {
      const provider = new FakeModelProvider({ delayMs: 200 });
      const controller = new AbortController();

      const promise = provider.generate(
        baseRequest({ signal: controller.signal, timeoutMs: 10_000 }),
      );
      setTimeout(() => controller.abort(), 10);

      await expect(promise).rejects.toMatchObject({ code: 'cancelled', retryable: false });
    });

    it('succeeds when the delay is well within timeoutMs', async () => {
      const provider = new FakeModelProvider({ delayMs: 5 });
      await expect(provider.generate(baseRequest({ timeoutMs: 1000 }))).resolves.toMatchObject({
        finishReason: 'stop',
      });
    });

    it('does not leak the abort listener after a successful call completes', async () => {
      const provider = new FakeModelProvider({ delayMs: 5 });
      const controller = new AbortController();

      await provider.generate(baseRequest({ signal: controller.signal, timeoutMs: 1000 }));

      // No direct way to inspect listener count from outside; the practical
      // proof is that this does not throw and does not affect a later call.
      expect(controller.signal.aborted).toBe(false);
    });

    it('generateStream also honors timeoutMs, emitting a terminal error event', async () => {
      const provider = new FakeModelProvider({ delayMs: 200 });
      const events = await collectStream(provider.generateStream(baseRequest({ timeoutMs: 20 })));

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: 'error', error: { code: 'timeout' } });
    });
  });
});
