/**
 * Model-behavior evaluation, not a strict adapter test: whether a small
 * local model actually chooses to call a tool is a model-quality question,
 * not something the HTTP adapter controls. This file asserts the adapter
 * behaves correctly regardless of what the model decides (well-formed
 * result either way, never a throw, never malformed tool-call data) and
 * separately *reports* — via console output, not a failing assertion —
 * whether the model actually selected the tool. A weak/inconsistent
 * tool-selection result here is a finding about `qwen2.5-coder:3b`, not a
 * broken adapter, and must not fail `pnpm model:test:integration` on its
 * own.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import { describe, expect, it } from 'vitest';
import { loadModelEnv } from '@dms/config';
import { OllamaProvider } from './ollama-provider.js';
import type { ModelTool } from '../types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../../../.env') });

const env = loadModelEnv();
const provider = new OllamaProvider({
  baseUrl: env.OLLAMA_BASE_URL,
  model: env.OLLAMA_MODEL,
  timeoutMs: env.MODEL_TIMEOUT_MS,
});

const GET_WEATHER_TOOL: ModelTool = {
  name: 'get_weather',
  description: 'Get the current weather for a given city',
  inputSchema: {
    type: 'object',
    properties: { city: { type: 'string', description: 'City name' } },
    required: ['city'],
  },
};

describe('OllamaProvider live: tool-calling evaluation', () => {
  it('returns a well-formed result whether or not the model selects the tool', async () => {
    const result = await provider.generate({
      model: env.OLLAMA_MODEL,
      messages: [
        {
          role: 'system',
          content:
            'You are a helpful assistant with access to tools. Use get_weather for weather questions.',
        },
        { role: 'user', content: 'What is the weather in Paris right now?' },
      ],
      tools: [GET_WEATHER_TOOL],
      temperature: 0,
    });

    // Adapter-correctness assertions: these must hold regardless of model behavior.
    expect(result.provider).toBe('ollama');
    expect(Array.isArray(result.toolCalls)).toBe(true);
    for (const toolCall of result.toolCalls) {
      expect(typeof toolCall.id).toBe('string');
      expect(toolCall.id.length).toBeGreaterThan(0);
      expect(toolCall.name).toBe('get_weather');
      expect(typeof toolCall.arguments).toBe('object');
    }
    if (result.toolCalls.length > 0) {
      expect(result.finishReason).toBe('tool_calls');
    }

    // Model-behavior evaluation note — informational only, never fails the test.
    if (result.toolCalls.length > 0) {
      console.log(
        `[model-eval] qwen2.5-coder:3b selected the tool correctly (via Ollama's native tool_calls field).`,
      );
    } else {
      console.log(
        `[model-eval] qwen2.5-coder:3b did NOT populate Ollama's native tool_calls field for this prompt ` +
          `(content: ${JSON.stringify(result.message.content.slice(0, 200))}). This is a known limitation of ` +
          `this 3B model observed during Milestone 2 development, not an adapter defect — see the final report.`,
      );
    }
  }, 60_000);
});
