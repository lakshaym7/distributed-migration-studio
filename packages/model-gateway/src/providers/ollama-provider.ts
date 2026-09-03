import { z } from 'zod';
import { combineAbort } from '../timeout.js';
import { NdjsonParseError, NdjsonParser } from '../ndjson.js';
import { ModelProviderError, serializeModelProviderError } from '../types.js';
import type {
  ModelFinishReason,
  ModelMessage,
  ModelProvider,
  ModelRequest,
  ModelResult,
  ModelStreamEvent,
  ModelTool,
  ModelUsage,
  NormalizedToolCall,
  ProviderAvailability,
} from '../types.js';

/**
 * Ollama's `options` fields this provider will forward from
 * `request.providerOptions`. Anything else is rejected with a typed
 * `unsupported_option` error — only the rejected *key* ever appears in that
 * error, never its value. See `docs/architecture.md` for the portability
 * warning that comes with using this at all.
 */
const ALLOWED_OLLAMA_OPTIONS: ReadonlySet<string> = new Set([
  'top_p',
  'top_k',
  'repeat_penalty',
  'presence_penalty',
  'frequency_penalty',
  'seed',
  'stop',
  'num_ctx',
  'mirostat',
  'mirostat_eta',
  'mirostat_tau',
]);

export interface OllamaProviderConfig {
  /** Must come from validated application configuration — never a user-controlled request field (avoids SSRF). */
  baseUrl: string;
  /** Default model used when a request doesn't specify one for some reason; in practice every ModelRequest already carries `model`. */
  model: string;
  /** Default request timeout, in ms, when `request.timeoutMs` is not set. Meant for generation, which can legitimately take a while on a small local model. */
  timeoutMs: number;
  /** Timeout, in ms, for `checkAvailability()`'s version/tags calls — deliberately short and independent of `timeoutMs`, since a system-status check must not hang for as long as a generation request is allowed to. Defaults to 3000ms. */
  availabilityTimeoutMs?: number;
  /** Injectable for tests; defaults to the global `fetch`. */
  fetchImpl?: typeof fetch;
}

const DEFAULT_AVAILABILITY_TIMEOUT_MS = 3000;

const ollamaToolCallSchema = z.object({
  function: z.object({
    name: z.string(),
    arguments: z.record(z.unknown()),
  }),
});

const ollamaMessageSchema = z.object({
  role: z.string().optional(),
  content: z.string().optional().default(''),
  tool_calls: z.array(ollamaToolCallSchema).optional(),
});

const ollamaChatResponseSchema = z.object({
  model: z.string(),
  created_at: z.string(),
  message: ollamaMessageSchema,
  done: z.boolean(),
  done_reason: z.string().optional(),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional(),
});

const ollamaStreamChunkSchema = z.object({
  model: z.string().optional(),
  message: ollamaMessageSchema.optional(),
  done: z.boolean(),
  done_reason: z.string().optional(),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional(),
});

const ollamaTagsResponseSchema = z.object({
  models: z.array(z.object({ name: z.string(), model: z.string() }).passthrough()),
});

function round(ms: number): number {
  return Math.round(ms * 100) / 100;
}

function mapMessage(message: ModelMessage): Record<string, unknown> {
  const mapped: Record<string, unknown> = { role: message.role, content: message.content };
  if (message.role === 'assistant' && message.toolCalls && message.toolCalls.length > 0) {
    mapped.tool_calls = message.toolCalls.map((toolCall) => ({
      function: { name: toolCall.name, arguments: toolCall.arguments },
    }));
  }
  return mapped;
}

function mapTool(tool: ModelTool): Record<string, unknown> {
  return {
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
  };
}

function normalizeToolCalls(
  toolCalls: z.infer<typeof ollamaToolCallSchema>[] | undefined,
): NormalizedToolCall[] {
  if (!toolCalls) return [];
  return toolCalls.map((toolCall) => ({
    id: crypto.randomUUID(),
    name: toolCall.function.name,
    arguments: toolCall.function.arguments,
  }));
}

function finishReasonFrom(
  doneReason: string | undefined,
  hasToolCalls: boolean,
): ModelFinishReason {
  if (hasToolCalls) return 'tool_calls';
  if (doneReason === 'length') return 'length';
  return 'stop';
}

/**
 * `ModelProvider` backed by a local Ollama instance's native HTTP API
 * (`/api/chat`, `/api/version`, `/api/tags`). Uses `fetch` directly — no
 * Ollama SDK dependency, so there is nothing vendor-specific to swap out
 * later beyond this one file.
 *
 * Design choice: `generate()` calls Ollama with `stream: false` rather than
 * consuming `generateStream()` internally and reassembling it. Ollama
 * supports non-streaming mode natively, so this is both simpler and more
 * reliable than stream reassembly (no risk of a partial-chunk bug in the
 * non-streaming path).
 */
export class OllamaProvider implements ModelProvider {
  readonly providerId = 'ollama';
  readonly capabilities = { streaming: true, toolCalls: true, structuredOutput: true } as const;

  private readonly config: OllamaProviderConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(config: OllamaProviderConfig) {
    this.config = config;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async generate(request: ModelRequest): Promise<ModelResult> {
    this.validateProviderOptions(request.providerOptions);
    const combined = combineAbort(request.signal, request.timeoutMs ?? this.config.timeoutMs);
    const start = performance.now();

    try {
      if (combined.signal.aborted) {
        throw this.abortError(combined.reason());
      }

      const response = await this.fetchImpl(`${this.config.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(this.buildRequestBody(request, false)),
        signal: combined.signal,
      });

      if (!response.ok) {
        throw await this.errorFromResponse(response);
      }

      let json: unknown;
      try {
        json = await response.json();
      } catch (cause) {
        throw new ModelProviderError({
          provider: this.providerId,
          code: 'invalid_response',
          message: 'Ollama returned a response that was not valid JSON',
          retryable: false,
          cause,
        });
      }

      return this.normalizeChatResponse(json, performance.now() - start);
    } catch (error) {
      throw this.normalizeError(error, combined);
    } finally {
      combined.cleanup();
    }
  }

  async *generateStream(request: ModelRequest): AsyncIterable<ModelStreamEvent> {
    const combined = combineAbort(request.signal, request.timeoutMs ?? this.config.timeoutMs);

    try {
      this.validateProviderOptions(request.providerOptions);

      if (combined.signal.aborted) {
        throw this.abortError(combined.reason());
      }

      const response = await this.fetchImpl(`${this.config.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(this.buildRequestBody(request, true)),
        signal: combined.signal,
      });

      if (!response.ok) {
        throw await this.errorFromResponse(response);
      }
      if (!response.body) {
        throw new ModelProviderError({
          provider: this.providerId,
          code: 'invalid_response',
          message: 'Ollama returned a streaming response with no body',
          retryable: false,
        });
      }

      const id = crypto.randomUUID();
      yield { type: 'start', id, provider: this.providerId, model: request.model };

      let finishReason: ModelFinishReason = 'stop';
      let usage: ModelUsage = {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
      };
      let sawToolCalls = false;

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = new NdjsonParser();

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          for (const raw of parser.push(decoder.decode(value, { stream: true }))) {
            const outcome = this.parseStreamChunk(raw);
            if (outcome.textDelta) yield { type: 'text-delta', delta: outcome.textDelta };
            for (const toolCall of outcome.toolCalls) {
              sawToolCalls = true;
              yield { type: 'tool-call', toolCall };
            }
            if (outcome.usage) usage = outcome.usage;
            if (outcome.finishReasonHint) finishReason = outcome.finishReasonHint;
          }
        }

        for (const raw of parser.flush()) {
          const outcome = this.parseStreamChunk(raw);
          if (outcome.textDelta) yield { type: 'text-delta', delta: outcome.textDelta };
          for (const toolCall of outcome.toolCalls) {
            sawToolCalls = true;
            yield { type: 'tool-call', toolCall };
          }
          if (outcome.usage) usage = outcome.usage;
          if (outcome.finishReasonHint) finishReason = outcome.finishReasonHint;
        }
      } finally {
        reader.releaseLock();
      }

      yield { type: 'usage', usage };
      yield { type: 'finish', finishReason: sawToolCalls ? 'tool_calls' : finishReason };
    } catch (error) {
      yield {
        type: 'error',
        error: serializeModelProviderError(this.normalizeError(error, combined)),
      };
    } finally {
      combined.cleanup();
    }
  }

  async checkAvailability(): Promise<ProviderAvailability> {
    const timeoutMs = this.config.availabilityTimeoutMs ?? DEFAULT_AVAILABILITY_TIMEOUT_MS;
    const start = performance.now();
    try {
      const versionResponse = await this.fetchImpl(`${this.config.baseUrl}/api/version`, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!versionResponse.ok) {
        return this.unavailable('Ollama responded with an error checking its version');
      }
      const latencyMs = round(performance.now() - start);

      const tagsResponse = await this.fetchImpl(`${this.config.baseUrl}/api/tags`, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!tagsResponse.ok) {
        return {
          ...this.unavailable('Could not list installed models'),
          reachable: true,
          latencyMs,
        };
      }

      const parsedTags = ollamaTagsResponseSchema.safeParse(await tagsResponse.json());
      if (!parsedTags.success) {
        return {
          ...this.unavailable('Unexpected response listing installed models'),
          reachable: true,
          latencyMs,
        };
      }

      const installed = parsedTags.data.models.some(
        (m) => m.name === this.config.model || m.model === this.config.model,
      );

      return {
        available: installed,
        reachable: true,
        modelInstalled: installed,
        configuredModel: this.config.model,
        latencyMs,
        message: installed ? undefined : `Model "${this.config.model}" is not installed`,
      };
    } catch {
      return this.unavailable('Could not reach Ollama');
    }
  }

  private unavailable(message: string): ProviderAvailability {
    return {
      available: false,
      reachable: false,
      modelInstalled: undefined,
      configuredModel: this.config.model,
      latencyMs: null,
      message,
    };
  }

  private validateProviderOptions(options: Readonly<Record<string, unknown>> | undefined): void {
    if (!options) return;
    for (const key of Object.keys(options)) {
      if (!ALLOWED_OLLAMA_OPTIONS.has(key)) {
        throw new ModelProviderError({
          provider: this.providerId,
          code: 'unsupported_option',
          message: `Unsupported Ollama option: "${key}"`,
          retryable: false,
        });
      }
    }
  }

  private buildRequestBody(request: ModelRequest, stream: boolean): Record<string, unknown> {
    const options: Record<string, unknown> = {};
    if (request.temperature !== undefined) options.temperature = request.temperature;
    if (request.maxOutputTokens !== undefined) options.num_predict = request.maxOutputTokens;
    if (request.providerOptions) Object.assign(options, request.providerOptions);

    const body: Record<string, unknown> = {
      model: request.model,
      messages: request.messages.map(mapMessage),
      stream,
    };
    if (Object.keys(options).length > 0) body.options = options;
    if (request.tools && request.tools.length > 0) body.tools = request.tools.map(mapTool);
    if (request.responseFormat?.type === 'json_schema') body.format = request.responseFormat.schema;

    return body;
  }

  private normalizeChatResponse(json: unknown, latencyMs: number): ModelResult {
    const parsed = ollamaChatResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new ModelProviderError({
        provider: this.providerId,
        code: 'invalid_response',
        message: 'Ollama response did not match the expected shape',
        retryable: false,
      });
    }

    const data = parsed.data;
    const toolCalls = normalizeToolCalls(data.message.tool_calls);
    const inputTokens = data.prompt_eval_count ?? 0;
    const outputTokens = data.eval_count ?? 0;

    return {
      id: `ollama-${data.created_at}`,
      provider: this.providerId,
      model: data.model,
      message: {
        role: 'assistant',
        content: data.message.content,
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
      },
      toolCalls,
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        estimatedCostUsd: 0,
      },
      finishReason: finishReasonFrom(data.done_reason, toolCalls.length > 0),
      latencyMs: round(latencyMs),
    };
  }

  private parseStreamChunk(raw: unknown): {
    textDelta?: string;
    toolCalls: NormalizedToolCall[];
    usage?: ModelUsage;
    finishReasonHint?: ModelFinishReason;
  } {
    const parsed = ollamaStreamChunkSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ModelProviderError({
        provider: this.providerId,
        code: 'invalid_response',
        message: 'Ollama sent a malformed streaming chunk',
        retryable: false,
      });
    }

    const chunk = parsed.data;
    const toolCalls = normalizeToolCalls(chunk.message?.tool_calls);
    const textDelta =
      chunk.message?.content && chunk.message.content.length > 0
        ? chunk.message.content
        : undefined;

    if (!chunk.done) {
      return { textDelta, toolCalls };
    }

    const inputTokens = chunk.prompt_eval_count ?? 0;
    const outputTokens = chunk.eval_count ?? 0;
    return {
      textDelta,
      toolCalls,
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        estimatedCostUsd: 0,
      },
      finishReasonHint: finishReasonFrom(chunk.done_reason, false),
    };
  }

  private async errorFromResponse(response: Response): Promise<ModelProviderError> {
    let bodyText = '';
    try {
      bodyText = await response.text();
    } catch {
      // best-effort only
    }

    if (response.status === 404 && /not found/i.test(bodyText)) {
      return new ModelProviderError({
        provider: this.providerId,
        code: 'model_not_found',
        message: `Model "${this.config.model}" is not installed on Ollama`,
        retryable: false,
      });
    }
    if (response.status === 429) {
      return new ModelProviderError({
        provider: this.providerId,
        code: 'rate_limited',
        message: 'Ollama is busy; try again shortly',
        retryable: true,
      });
    }
    if (response.status >= 500) {
      return new ModelProviderError({
        provider: this.providerId,
        code: 'provider_unavailable',
        message: `Ollama responded with HTTP ${response.status}`,
        retryable: true,
      });
    }
    return new ModelProviderError({
      provider: this.providerId,
      code: 'invalid_request',
      message: `Ollama rejected the request (HTTP ${response.status})`,
      retryable: false,
    });
  }

  private normalizeError(
    error: unknown,
    combined: ReturnType<typeof combineAbort>,
  ): ModelProviderError {
    if (error instanceof ModelProviderError) return error;
    if (error instanceof NdjsonParseError) {
      return new ModelProviderError({
        provider: this.providerId,
        code: 'invalid_response',
        message: 'Ollama sent malformed streaming data',
        retryable: false,
        cause: error,
      });
    }
    if (combined.signal.aborted) return this.abortError(combined.reason());
    return new ModelProviderError({
      provider: this.providerId,
      code: 'provider_unavailable',
      message: 'Could not reach the Ollama service',
      retryable: true,
      cause: error,
    });
  }

  private abortError(reason: 'timeout' | 'cancelled' | undefined): ModelProviderError {
    if (reason === 'timeout') {
      return new ModelProviderError({
        provider: this.providerId,
        code: 'timeout',
        message: 'Request exceeded the configured timeout',
        retryable: true,
      });
    }
    return new ModelProviderError({
      provider: this.providerId,
      code: 'cancelled',
      message: 'Request was cancelled by the caller',
      retryable: false,
    });
  }
}
