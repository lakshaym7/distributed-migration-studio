import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { Logger } from '@dms/observability';
import { ModelGateway } from './gateway.js';
import { FakeModelProvider } from './fake-provider.js';
import { ModelProviderError } from './types.js';
import type { ModelRequest, ModelResult } from './types.js';

function fakeLogger(): Logger {
  const logger: Logger = {
    fatal: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    withCorrelation: vi.fn(() => logger),
  };
  return logger;
}

function request(overrides: Partial<ModelRequest> = {}): ModelRequest {
  return { model: 'fake-model', messages: [{ role: 'user', content: 'hi' }], ...overrides };
}

describe('ModelGateway registration and resolution', () => {
  it('throws when constructed with a defaultProviderId that was never registered', () => {
    expect(
      () =>
        new ModelGateway({
          providers: [new FakeModelProvider()],
          defaultProviderId: 'ollama',
          logger: fakeLogger(),
        }),
    ).toThrow(ModelProviderError);
  });

  it('routes generate() to the default provider', async () => {
    const provider = new FakeModelProvider({ providerId: 'fake' });
    const gateway = new ModelGateway({
      providers: [provider],
      defaultProviderId: 'fake',
      logger: fakeLogger(),
    });

    await gateway.generate(request());
    expect(provider.callsMade).toBe(1);
  });

  it('routes generate() to a non-default provider when providerId is given', async () => {
    const primary = new FakeModelProvider({ providerId: 'fake' });
    const secondary = new FakeModelProvider({ providerId: 'secondary' });
    const gateway = new ModelGateway({
      providers: [primary, secondary],
      defaultProviderId: 'fake',
      logger: fakeLogger(),
    });

    await gateway.generate(request(), { providerId: 'secondary' });

    expect(secondary.callsMade).toBe(1);
    expect(primary.callsMade).toBe(0);
  });

  it('rejects an unknown provider id with a typed provider_unavailable error', async () => {
    const gateway = new ModelGateway({
      providers: [new FakeModelProvider({ providerId: 'fake' })],
      defaultProviderId: 'fake',
      logger: fakeLogger(),
    });

    await expect(gateway.generate(request(), { providerId: 'nope' })).rejects.toMatchObject({
      code: 'provider_unavailable',
    });
  });

  it('never falls back to a different provider when the resolved one fails', async () => {
    const failing = new FakeModelProvider({
      providerId: 'fake',
      responses: () => {
        throw new ModelProviderError({
          provider: 'fake',
          code: 'provider_unavailable',
          message: 'down',
          retryable: true,
        });
      },
    });
    const other = new FakeModelProvider({ providerId: 'other' });
    const gateway = new ModelGateway({
      providers: [failing, other],
      defaultProviderId: 'fake',
      logger: fakeLogger(),
    });

    await expect(gateway.generate(request())).rejects.toMatchObject({ provider: 'fake' });
    expect(other.callsMade).toBe(0);
  });
});

describe('ModelGateway capability checks', () => {
  it('rejects a tool-calling request before calling a provider that does not support tools', async () => {
    const provider = new FakeModelProvider({
      providerId: 'fake',
      capabilities: { toolCalls: false },
    });
    const gateway = new ModelGateway({
      providers: [provider],
      defaultProviderId: 'fake',
      logger: fakeLogger(),
    });

    await expect(
      gateway.generate(request({ tools: [{ name: 't', description: 'd', inputSchema: {} }] })),
    ).rejects.toMatchObject({ code: 'invalid_request' });
    expect(provider.callsMade).toBe(0);
  });

  it('rejects a structured-output request before calling a provider that does not support it', async () => {
    const provider = new FakeModelProvider({
      providerId: 'fake',
      capabilities: { structuredOutput: false },
    });
    const gateway = new ModelGateway({
      providers: [provider],
      defaultProviderId: 'fake',
      logger: fakeLogger(),
    });

    await expect(
      gateway.generate(request({ responseFormat: { type: 'json_schema', schema: {} } })),
    ).rejects.toMatchObject({ code: 'invalid_request' });
    expect(provider.callsMade).toBe(0);
  });
});

describe('ModelGateway structured output validation', () => {
  const schema = z.object({ status: z.literal('ready') });

  it('returns structuredOutput when the response matches the schema', async () => {
    const provider = new FakeModelProvider({
      providerId: 'fake',
      responses: (): ModelResult => ({
        id: 'r1',
        provider: 'fake',
        model: 'fake-model',
        message: { role: 'assistant', content: '{"status":"ready"}' },
        toolCalls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        finishReason: 'stop',
        latencyMs: 0,
      }),
    });
    const gateway = new ModelGateway({
      providers: [provider],
      defaultProviderId: 'fake',
      logger: fakeLogger(),
    });

    const result = await gateway.generate(request(), { responseSchema: schema });
    expect(result.structuredOutput).toEqual({ status: 'ready' });
  });

  it('throws invalid_response when the content is not valid JSON', async () => {
    const provider = new FakeModelProvider({
      providerId: 'fake',
      responses: (): ModelResult => ({
        id: 'r1',
        provider: 'fake',
        model: 'fake-model',
        message: { role: 'assistant', content: 'not json' },
        toolCalls: [],
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        finishReason: 'stop',
        latencyMs: 0,
      }),
    });
    const gateway = new ModelGateway({
      providers: [provider],
      defaultProviderId: 'fake',
      logger: fakeLogger(),
    });

    await expect(gateway.generate(request(), { responseSchema: schema })).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });

  it('throws schema_validation_failed when JSON is valid but does not match', async () => {
    const provider = new FakeModelProvider({
      providerId: 'fake',
      responses: (): ModelResult => ({
        id: 'r1',
        provider: 'fake',
        model: 'fake-model',
        message: { role: 'assistant', content: '{"status":"not-ready"}' },
        toolCalls: [],
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        finishReason: 'stop',
        latencyMs: 0,
      }),
    });
    const gateway = new ModelGateway({
      providers: [provider],
      defaultProviderId: 'fake',
      logger: fakeLogger(),
    });

    await expect(gateway.generate(request(), { responseSchema: schema })).rejects.toMatchObject({
      code: 'schema_validation_failed',
    });
  });
});

describe('ModelGateway logging', () => {
  it('logs correlated, non-sensitive metadata on success — never the prompt or full response', async () => {
    const logger = fakeLogger();
    const provider = new FakeModelProvider({ providerId: 'fake' });
    const gateway = new ModelGateway({ providers: [provider], defaultProviderId: 'fake', logger });

    await gateway.generate(
      request({ messages: [{ role: 'user', content: 'super secret prompt' }] }),
      {
        correlation: { requestId: 'req-1', operation: 'unit-test' },
      },
    );

    expect(logger.withCorrelation).toHaveBeenCalledWith({
      requestId: 'req-1',
      operation: 'unit-test',
    });
    expect(logger.info).toHaveBeenCalledTimes(1);
    const [payload, message] = (logger.info as ReturnType<typeof vi.fn>).mock.calls[0] as [
      Record<string, unknown>,
      string,
    ];
    expect(message).toBe('model generation completed');
    expect(payload).toMatchObject({ provider: 'fake', model: 'fake-model' });
    // operation/requestId live on the correlated child logger (asserted via
    // withCorrelation above), not duplicated into this payload.
    expect(payload).not.toHaveProperty('operation');
    expect(typeof payload.latencyMs).toBe('number');
    expect(JSON.stringify(payload)).not.toContain('super secret prompt');
  });

  it('logs an errorCategory on failure', async () => {
    const logger = fakeLogger();
    const provider = new FakeModelProvider({
      providerId: 'fake',
      responses: () => {
        throw new ModelProviderError({
          provider: 'fake',
          code: 'timeout',
          message: 'boom',
          retryable: true,
        });
      },
    });
    const gateway = new ModelGateway({ providers: [provider], defaultProviderId: 'fake', logger });

    await expect(gateway.generate(request())).rejects.toBeInstanceOf(ModelProviderError);

    expect(logger.error).toHaveBeenCalledTimes(1);
    const [payload] = (logger.error as ReturnType<typeof vi.fn>).mock.calls[0] as [
      Record<string, unknown>,
    ];
    expect(payload.errorCategory).toBe('timeout');
  });
});

describe('ModelGateway.generateStream', () => {
  it('passes through provider stream events and logs a summary at the end', async () => {
    const logger = fakeLogger();
    const provider = new FakeModelProvider({
      providerId: 'fake',
      responses: (): ModelResult => ({
        id: 'r1',
        provider: 'fake',
        model: 'fake-model',
        message: { role: 'assistant', content: '' },
        toolCalls: [{ id: 't1', name: 'x', arguments: {} }],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        finishReason: 'tool_calls',
        latencyMs: 0,
      }),
    });
    const gateway = new ModelGateway({ providers: [provider], defaultProviderId: 'fake', logger });

    const events = [];
    for await (const event of gateway.generateStream(request())) events.push(event);

    expect(events.some((e) => e.type === 'tool-call')).toBe(true);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ toolCallCount: 1, finishReason: 'tool_calls' }),
      'model stream completed',
    );
  });
});

describe('ModelGateway.checkAvailability', () => {
  it('delegates to the resolved provider checkAvailability()', async () => {
    const provider = new FakeModelProvider({
      providerId: 'fake',
      availability: { available: true, modelInstalled: true },
    });
    const gateway = new ModelGateway({
      providers: [provider],
      defaultProviderId: 'fake',
      logger: fakeLogger(),
    });

    const availability = await gateway.checkAvailability();
    expect(availability.available).toBe(true);
  });
});
