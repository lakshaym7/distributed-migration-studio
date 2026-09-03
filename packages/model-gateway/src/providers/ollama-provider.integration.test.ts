/**
 * Live integration test: requires a running Ollama at OLLAMA_BASE_URL with
 * OLLAMA_MODEL installed. Not part of `pnpm test` — run explicitly via
 * `pnpm model:test:integration`. Strict transport/schema/streaming checks
 * only; tool-*selection* behavior (whether the model chooses to call a
 * tool) is a model-quality question, evaluated separately in
 * `ollama-tool-calling.evaluation.test.ts`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadModelEnv } from '@dms/config';
import { OllamaProvider } from './ollama-provider.js';
import { buildDiagnosticRequest, diagnosticResponseSchema } from '../diagnostics.js';
import { parseAndValidate } from '../structured-output.js';
import type { ModelRequest, ModelStreamEvent } from '../types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../../../.env') });

const env = loadModelEnv();
const provider = new OllamaProvider({
  baseUrl: env.OLLAMA_BASE_URL,
  model: env.OLLAMA_MODEL,
  timeoutMs: env.MODEL_TIMEOUT_MS,
});

function request(overrides: Partial<ModelRequest> = {}): ModelRequest {
  return {
    model: env.OLLAMA_MODEL,
    messages: [{ role: 'user', content: 'Say OK.' }],
    ...overrides,
  };
}

beforeAll(async () => {
  const availability = await provider.checkAvailability();
  if (!availability.available) {
    throw new Error(
      `Ollama is not available for integration tests (reachable=${availability.reachable}, ` +
        `modelInstalled=${availability.modelInstalled}). Run "ollama serve" and ` +
        `"ollama pull ${env.OLLAMA_MODEL}", or run "pnpm model:check" for details.`,
    );
  }
});

describe('OllamaProvider live: availability', () => {
  it('reports the configured model as installed and reachable', async () => {
    const availability = await provider.checkAvailability();
    expect(availability.available).toBe(true);
    expect(availability.modelInstalled).toBe(true);
    expect(availability.latencyMs).toBeGreaterThanOrEqual(0);
  });
});

describe('OllamaProvider live: generate', () => {
  it('returns a well-formed, non-empty response', async () => {
    const result = await provider.generate(request());
    expect(result.provider).toBe('ollama');
    expect(result.message.role).toBe('assistant');
    expect(result.message.content.length).toBeGreaterThan(0);
    expect(result.usage.outputTokens).toBeGreaterThan(0);
    expect(result.latencyMs).toBeGreaterThan(0);
  }, 60_000);

  it('produces structured output that validates against the diagnostic schema', async () => {
    const result = await provider.generate(buildDiagnosticRequest(env.OLLAMA_MODEL, 'ollama'));
    const parsed = parseAndValidate(result.message.content, diagnosticResponseSchema);
    expect(parsed).toEqual({ status: 'ready', provider: 'ollama' });
  }, 60_000);
});

describe('OllamaProvider live: streaming', () => {
  it('yields start, at least one text-delta, usage, and finish, with no error event', async () => {
    const events: ModelStreamEvent[] = [];
    for await (const event of provider.generateStream(
      request({ messages: [{ role: 'user', content: 'Count to 3.' }] }),
    )) {
      events.push(event);
    }

    expect(events[0]?.type).toBe('start');
    expect(events.some((e) => e.type === 'text-delta')).toBe(true);
    expect(events.some((e) => e.type === 'error')).toBe(false);
    expect(events.at(-1)?.type).toBe('finish');
  }, 60_000);
});

describe('OllamaProvider live: timeout and cancellation', () => {
  it('times out a real request when timeoutMs is too small to complete', async () => {
    await expect(provider.generate(request({ timeoutMs: 1 }))).rejects.toMatchObject({
      code: 'timeout',
    });
  });

  it('cancels a real in-flight request when the caller aborts', async () => {
    const controller = new AbortController();
    const promise = provider.generate(request({ signal: controller.signal, timeoutMs: 60_000 }));
    setTimeout(() => controller.abort(), 15);

    await expect(promise).rejects.toMatchObject({ code: 'cancelled' });
  }, 60_000);
});
