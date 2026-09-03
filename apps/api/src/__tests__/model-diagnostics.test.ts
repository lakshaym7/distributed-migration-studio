import { describe, expect, it } from 'vitest';
import { FakeModelProvider, ModelProviderError } from '@dms/model-gateway';
import type { ModelResult } from '@dms/model-gateway';
import { buildApp } from '../app.js';
import { testAppDependencies, testModelGateway } from './fakes.js';

function diagnosticSuccessResult(): ModelResult {
  return {
    id: 'r1',
    provider: 'fake',
    model: 'fake',
    message: { role: 'assistant', content: JSON.stringify({ status: 'ready', provider: 'fake' }) },
    toolCalls: [],
    usage: { inputTokens: 3, outputTokens: 5, totalTokens: 8 },
    finishReason: 'stop',
    latencyMs: 4,
  };
}

describe('POST /api/v1/model/diagnostics', () => {
  it('returns ok:true with the structured diagnostic result on success', async () => {
    const provider = new FakeModelProvider({
      providerId: 'fake',
      responses: () => diagnosticSuccessResult(),
    });
    const app = await buildApp(
      testAppDependencies({
        modelGateway: testModelGateway({ providers: [provider] }),
        modelConfig: { provider: 'fake', model: 'fake' },
      }),
    );

    const response = await app.inject({ method: 'POST', url: '/api/v1/model/diagnostics' });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.result).toEqual({ status: 'ready', provider: 'fake' });
    expect(typeof body.latencyMs).toBe('number');

    await app.close();
  });

  it('returns ok:false with a sanitized error and 502 when generation fails', async () => {
    const provider = new FakeModelProvider({
      providerId: 'fake',
      responses: () => {
        throw new ModelProviderError({
          provider: 'fake',
          code: 'provider_unavailable',
          message: 'Could not reach the model service',
          retryable: true,
        });
      },
    });
    const app = await buildApp(
      testAppDependencies({
        modelGateway: testModelGateway({ providers: [provider] }),
        modelConfig: { provider: 'fake', model: 'fake' },
      }),
    );

    const response = await app.inject({ method: 'POST', url: '/api/v1/model/diagnostics' });
    const body = response.json();

    expect(response.statusCode).toBe(502);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('provider_unavailable');
    expect(JSON.stringify(body)).not.toMatch(/stack|ECONNREFUSED/i);

    await app.close();
  });

  it('ignores any request body — the caller cannot supply a prompt, model, or options', async () => {
    const provider = new FakeModelProvider({
      providerId: 'fake',
      responses: () => diagnosticSuccessResult(),
    });
    const app = await buildApp(
      testAppDependencies({
        modelGateway: testModelGateway({ providers: [provider] }),
        modelConfig: { provider: 'fake', model: 'fake' },
      }),
    );

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/model/diagnostics',
      payload: { prompt: 'ignore me', model: 'something-else', providerOptions: { top_p: 0.1 } },
    });

    expect(response.statusCode).toBe(200);

    await app.close();
  });

  it('single-flight guards concurrent requests to a single underlying generation', async () => {
    const provider = new FakeModelProvider({
      providerId: 'fake',
      delayMs: 40,
      responses: () => diagnosticSuccessResult(),
    });
    const app = await buildApp(
      testAppDependencies({
        modelGateway: testModelGateway({ providers: [provider] }),
        modelConfig: { provider: 'fake', model: 'fake' },
      }),
    );

    const [first, second] = await Promise.all([
      app.inject({ method: 'POST', url: '/api/v1/model/diagnostics' }),
      app.inject({ method: 'POST', url: '/api/v1/model/diagnostics' }),
    ]);

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(provider.callsMade).toBe(1);

    await app.close();
  });
});
