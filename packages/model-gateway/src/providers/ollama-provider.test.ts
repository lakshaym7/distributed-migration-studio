import { describe, expect, it, vi } from 'vitest';
import { OllamaProvider } from './ollama-provider.js';
import type { ModelRequest, ModelStreamEvent } from '../types.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function textResponse(body: string, status = 200): Response {
  return new Response(body, { status });
}

/** Simulates a real fetch: resolves with `response` after `delayMs`, or rejects when the signal aborts, whichever comes first. */
function delayedFetch(response: Response, delayMs: number): typeof fetch {
  return vi.fn((_url, init?: RequestInit) => {
    return new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(response), delayMs);
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      });
    });
  }) as unknown as typeof fetch;
}

function ndjsonStreamResponse(
  lines: string[],
  opts: { chunkBoundaries?: number[] } = {},
): Response {
  const full = lines.map((l) => `${l}\n`).join('');
  const encoder = new TextEncoder();
  const bytes = encoder.encode(full);
  const boundaries = opts.chunkBoundaries ?? [bytes.length];

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let start = 0;
      for (const end of boundaries) {
        controller.enqueue(bytes.slice(start, end));
        start = end;
      }
      if (start < bytes.length) controller.enqueue(bytes.slice(start));
      controller.close();
    },
  });

  return new Response(stream, { status: 200 });
}

function baseRequest(overrides: Partial<ModelRequest> = {}): ModelRequest {
  return {
    model: 'qwen2.5-coder:3b',
    messages: [{ role: 'user', content: 'hello' }],
    ...overrides,
  };
}

function provider(fetchImpl: typeof fetch, overrides: Partial<{ timeoutMs: number }> = {}) {
  return new OllamaProvider({
    baseUrl: 'http://localhost:11434',
    model: 'qwen2.5-coder:3b',
    timeoutMs: overrides.timeoutMs ?? 5000,
    fetchImpl,
  });
}

async function collectStream(stream: AsyncIterable<ModelStreamEvent>): Promise<ModelStreamEvent[]> {
  const events: ModelStreamEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

const OLLAMA_CHAT_RESPONSE = {
  model: 'qwen2.5-coder:3b',
  created_at: '2026-01-01T00:00:00Z',
  message: { role: 'assistant', content: 'Hi there!' },
  done: true,
  done_reason: 'stop',
  prompt_eval_count: 10,
  eval_count: 4,
};

describe('OllamaProvider.generate (request translation)', () => {
  it('POSTs to /api/chat with translated messages, temperature, and maxOutputTokens', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(OLLAMA_CHAT_RESPONSE),
    ) as unknown as typeof fetch;
    const p = provider(fetchImpl);

    await p.generate(baseRequest({ temperature: 0.2, maxOutputTokens: 128 }));

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe('http://localhost:11434/api/chat');
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe('qwen2.5-coder:3b');
    expect(body.stream).toBe(false);
    expect(body.messages).toEqual([{ role: 'user', content: 'hello' }]);
    expect(body.options).toEqual({ temperature: 0.2, num_predict: 128 });
  });

  it('translates tools into Ollama function-tool shape', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(OLLAMA_CHAT_RESPONSE),
    ) as unknown as typeof fetch;
    const p = provider(fetchImpl);

    await p.generate(
      baseRequest({
        tools: [
          {
            name: 'get_weather',
            description: 'Get current weather',
            inputSchema: { type: 'object', properties: { city: { type: 'string' } } },
          },
        ],
      }),
    );

    const [, init] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.tools).toEqual([
      {
        type: 'function',
        function: {
          name: 'get_weather',
          description: 'Get current weather',
          parameters: { type: 'object', properties: { city: { type: 'string' } } },
        },
      },
    ]);
  });

  it('sets format to the JSON schema when structured output is requested', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(OLLAMA_CHAT_RESPONSE),
    ) as unknown as typeof fetch;
    const p = provider(fetchImpl);
    const schema = { type: 'object', properties: { status: { type: 'string' } } };

    await p.generate(baseRequest({ responseFormat: { type: 'json_schema', schema } }));

    const [, init] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string).format).toEqual(schema);
  });

  it('merges allowlisted providerOptions into the Ollama options bag', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(OLLAMA_CHAT_RESPONSE),
    ) as unknown as typeof fetch;
    const p = provider(fetchImpl);

    await p.generate(baseRequest({ providerOptions: { top_p: 0.9, num_ctx: 4096 } }));

    const [, init] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string).options).toMatchObject({ top_p: 0.9, num_ctx: 4096 });
  });

  it('rejects an unsupported providerOptions key without making a network request', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(OLLAMA_CHAT_RESPONSE),
    ) as unknown as typeof fetch;
    const p = provider(fetchImpl);

    await expect(
      p.generate(baseRequest({ providerOptions: { totally_made_up_option: true } })),
    ).rejects.toMatchObject({ code: 'unsupported_option' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('never includes a rejected option value in the error message, only its key', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(OLLAMA_CHAT_RESPONSE),
    ) as unknown as typeof fetch;
    const p = provider(fetchImpl);

    await expect(
      p.generate(baseRequest({ providerOptions: { secret_key: 'super-sensitive-value' } })),
    ).rejects.toMatchObject({
      message: expect.not.stringContaining('super-sensitive-value') as unknown as string,
    });
  });
});

describe('OllamaProvider.generate (response normalization)', () => {
  it('normalizes a plain text response', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(OLLAMA_CHAT_RESPONSE),
    ) as unknown as typeof fetch;
    const result = await provider(fetchImpl).generate(baseRequest());

    expect(result.provider).toBe('ollama');
    expect(result.model).toBe('qwen2.5-coder:3b');
    expect(result.message).toEqual({ role: 'assistant', content: 'Hi there!' });
    expect(result.toolCalls).toEqual([]);
    expect(result.usage).toEqual({
      inputTokens: 10,
      outputTokens: 4,
      totalTokens: 14,
      estimatedCostUsd: 0,
    });
    expect(result.finishReason).toBe('stop');
    expect(typeof result.latencyMs).toBe('number');
  });

  it('maps done_reason "length" to finishReason "length"', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ ...OLLAMA_CHAT_RESPONSE, done_reason: 'length' }),
    ) as unknown as typeof fetch;
    const result = await provider(fetchImpl).generate(baseRequest());
    expect(result.finishReason).toBe('length');
  });

  it('normalizes tool_calls into NormalizedToolCall[] and sets finishReason "tool_calls"', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        ...OLLAMA_CHAT_RESPONSE,
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [{ function: { name: 'get_weather', arguments: { city: 'Paris' } } }],
        },
      }),
    ) as unknown as typeof fetch;

    const result = await provider(fetchImpl).generate(baseRequest());

    expect(result.finishReason).toBe('tool_calls');
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0]).toMatchObject({
      name: 'get_weather',
      arguments: { city: 'Paris' },
    });
    expect(typeof result.toolCalls[0]?.id).toBe('string');
  });

  it('throws invalid_response for a body that does not match the expected shape', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ unexpected: true }),
    ) as unknown as typeof fetch;
    await expect(provider(fetchImpl).generate(baseRequest())).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });

  it('throws invalid_response for a body that is not valid JSON', async () => {
    const fetchImpl = vi.fn(async () => textResponse('not json', 200)) as unknown as typeof fetch;
    await expect(provider(fetchImpl).generate(baseRequest())).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });
});

describe('OllamaProvider.generate (error mapping)', () => {
  it('maps a 404 "not found" body to model_not_found', async () => {
    const fetchImpl = vi.fn(async () =>
      textResponse('{"error":"model \\"qwen2.5-coder:3b\\" not found, try pulling it first"}', 404),
    ) as unknown as typeof fetch;

    await expect(provider(fetchImpl).generate(baseRequest())).rejects.toMatchObject({
      code: 'model_not_found',
    });
  });

  it('maps a 500 response to provider_unavailable (retryable)', async () => {
    const fetchImpl = vi.fn(async () =>
      textResponse('internal error', 500),
    ) as unknown as typeof fetch;
    await expect(provider(fetchImpl).generate(baseRequest())).rejects.toMatchObject({
      code: 'provider_unavailable',
      retryable: true,
    });
  });

  it('maps a network-level rejection (unreachable service) to provider_unavailable', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;

    await expect(provider(fetchImpl).generate(baseRequest())).rejects.toMatchObject({
      code: 'provider_unavailable',
    });
  });

  it('never leaks the raw response body into the thrown error message', async () => {
    const fetchImpl = vi.fn(async () =>
      textResponse('password=hunter2 connection string leaked here', 500),
    ) as unknown as typeof fetch;

    await expect(provider(fetchImpl).generate(baseRequest())).rejects.toMatchObject({
      message: expect.not.stringContaining('hunter2') as unknown as string,
    });
  });
});

describe('OllamaProvider timeout and cancellation', () => {
  it('rejects with code "timeout" when the response takes longer than timeoutMs', async () => {
    const fetchImpl = delayedFetch(jsonResponse(OLLAMA_CHAT_RESPONSE), 200);
    await expect(
      provider(fetchImpl).generate(baseRequest({ timeoutMs: 20 })),
    ).rejects.toMatchObject({ code: 'timeout', retryable: true });
  });

  it('rejects with code "cancelled" when the caller aborts mid-request', async () => {
    const fetchImpl = delayedFetch(jsonResponse(OLLAMA_CHAT_RESPONSE), 200);
    const controller = new AbortController();
    const promise = provider(fetchImpl, { timeoutMs: 10_000 }).generate(
      baseRequest({ signal: controller.signal }),
    );
    setTimeout(() => controller.abort(), 10);

    await expect(promise).rejects.toMatchObject({ code: 'cancelled', retryable: false });
  });

  it('fails immediately without making a network request when the signal is already aborted', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(OLLAMA_CHAT_RESPONSE),
    ) as unknown as typeof fetch;
    const controller = new AbortController();
    controller.abort();

    await expect(
      provider(fetchImpl).generate(baseRequest({ signal: controller.signal })),
    ).rejects.toMatchObject({ code: 'cancelled' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('succeeds normally when the response arrives before the timeout', async () => {
    const fetchImpl = delayedFetch(jsonResponse(OLLAMA_CHAT_RESPONSE), 5);
    await expect(
      provider(fetchImpl).generate(baseRequest({ timeoutMs: 1000 })),
    ).resolves.toMatchObject({
      finishReason: 'stop',
    });
  });
});

describe('OllamaProvider.generateStream', () => {
  it('yields start, text-delta chunks, usage, and finish for a well-formed stream', async () => {
    const fetchImpl = vi.fn(async () =>
      ndjsonStreamResponse([
        JSON.stringify({
          model: 'qwen2.5-coder:3b',
          message: { role: 'assistant', content: 'Hi' },
          done: false,
        }),
        JSON.stringify({
          model: 'qwen2.5-coder:3b',
          message: { role: 'assistant', content: '!' },
          done: false,
        }),
        JSON.stringify({
          model: 'qwen2.5-coder:3b',
          message: { role: 'assistant', content: '' },
          done: true,
          done_reason: 'stop',
          prompt_eval_count: 5,
          eval_count: 2,
        }),
      ]),
    ) as unknown as typeof fetch;

    const events = await collectStream(provider(fetchImpl).generateStream(baseRequest()));

    expect(events[0]?.type).toBe('start');
    const deltas = events
      .filter((e) => e.type === 'text-delta')
      .map((e) => (e as { delta: string }).delta);
    expect(deltas).toEqual(['Hi', '!']);
    expect(events.find((e) => e.type === 'usage')).toMatchObject({
      usage: { inputTokens: 5, outputTokens: 2 },
    });
    expect(events.at(-1)).toMatchObject({ type: 'finish', finishReason: 'stop' });
  });

  it('handles NDJSON split across network chunk boundaries', async () => {
    const line1 = JSON.stringify({
      model: 'm',
      message: { role: 'assistant', content: 'ab' },
      done: false,
    });
    const line2 = JSON.stringify({
      model: 'm',
      message: { role: 'assistant', content: '' },
      done: true,
      done_reason: 'stop',
    });
    // Split mid-way through the first line, not on a newline.
    const splitPoint = Math.floor(line1.length / 2);

    const fetchImpl = vi.fn(async () =>
      ndjsonStreamResponse([line1, line2], { chunkBoundaries: [splitPoint] }),
    ) as unknown as typeof fetch;

    const events = await collectStream(provider(fetchImpl).generateStream(baseRequest()));
    const deltas = events
      .filter((e) => e.type === 'text-delta')
      .map((e) => (e as { delta: string }).delta);
    expect(deltas).toEqual(['ab']);
    expect(events.at(-1)).toMatchObject({ type: 'finish' });
  });

  it('handles multiple NDJSON events delivered in a single network chunk', async () => {
    const fetchImpl = vi.fn(async () =>
      ndjsonStreamResponse([
        JSON.stringify({ model: 'm', message: { role: 'assistant', content: 'a' }, done: false }),
        JSON.stringify({ model: 'm', message: { role: 'assistant', content: 'b' }, done: false }),
        JSON.stringify({
          model: 'm',
          message: { role: 'assistant', content: '' },
          done: true,
          done_reason: 'stop',
        }),
      ]),
    ) as unknown as typeof fetch;

    const events = await collectStream(provider(fetchImpl).generateStream(baseRequest()));
    const deltas = events
      .filter((e) => e.type === 'text-delta')
      .map((e) => (e as { delta: string }).delta);
    expect(deltas).toEqual(['a', 'b']);
  });

  it('yields a terminal error event (not a throw) for a malformed NDJSON line', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{not valid json}\n'));
        controller.close();
      },
    });
    const fetchImpl = vi.fn(
      async () => new Response(stream, { status: 200 }),
    ) as unknown as typeof fetch;

    const events = await collectStream(provider(fetchImpl).generateStream(baseRequest()));

    expect(events.some((e) => e.type === 'start')).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: 'error', error: { code: 'invalid_response' } });
  });

  it('yields a terminal error event for an unsupported provider option, without a network request', async () => {
    const fetchImpl = vi.fn(async () => ndjsonStreamResponse([])) as unknown as typeof fetch;

    const events = await collectStream(
      provider(fetchImpl).generateStream(baseRequest({ providerOptions: { nonsense: 1 } })),
    );

    expect(events).toEqual([
      { type: 'error', error: expect.objectContaining({ code: 'unsupported_option' }) },
    ]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('yields a terminal error event with code "timeout" rather than throwing', async () => {
    const fetchImpl = delayedFetch(ndjsonStreamResponse([]), 200);
    const events = await collectStream(
      provider(fetchImpl).generateStream(baseRequest({ timeoutMs: 20 })),
    );
    expect(events).toEqual([
      { type: 'error', error: expect.objectContaining({ code: 'timeout' }) },
    ]);
  });
});

describe('OllamaProvider.checkAvailability', () => {
  it('reports available:true when reachable and the configured model is installed', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.toString().endsWith('/api/version')) return jsonResponse({ version: '0.33.3' });
      if (url.toString().endsWith('/api/tags')) {
        return jsonResponse({ models: [{ name: 'qwen2.5-coder:3b', model: 'qwen2.5-coder:3b' }] });
      }
      throw new Error('unexpected url');
    }) as unknown as typeof fetch;

    const availability = await provider(fetchImpl).checkAvailability();
    expect(availability).toMatchObject({ available: true, reachable: true, modelInstalled: true });
  });

  it('reports modelInstalled:false with a sanitized message when the model is missing', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.toString().endsWith('/api/version')) return jsonResponse({ version: '0.33.3' });
      return jsonResponse({ models: [{ name: 'llama3:8b', model: 'llama3:8b' }] });
    }) as unknown as typeof fetch;

    const availability = await provider(fetchImpl).checkAvailability();
    expect(availability.available).toBe(false);
    expect(availability.modelInstalled).toBe(false);
    expect(availability.message).toContain('qwen2.5-coder:3b');
  });

  it('reports reachable:false with modelInstalled undefined when the service cannot be reached', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;

    const availability = await provider(fetchImpl).checkAvailability();
    expect(availability).toMatchObject({
      available: false,
      reachable: false,
      modelInstalled: undefined,
    });
  });
});
