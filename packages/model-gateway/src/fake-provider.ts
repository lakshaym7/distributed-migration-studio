import { combineAbort } from './timeout.js';
import { ModelProviderError, serializeModelProviderError } from './types.js';
import type {
  ModelCapabilities,
  ModelProvider,
  ModelRequest,
  ModelResult,
  ModelStreamEvent,
  ProviderAvailability,
} from './types.js';

export interface FakeModelProviderOptions {
  providerId?: string;
  capabilities?: Partial<ModelCapabilities>;
  /**
   * Either a fixed, ordered queue of responses to return one per call (in
   * order, throwing once exhausted), or a function computing a response
   * from the request. When omitted, a deterministic default response is
   * generated from the request's last user message.
   */
  responses?: ModelResult[] | ((request: ModelRequest) => ModelResult);
  /**
   * Simulates work taking `delayMs` before resolving/streaming. Lets tests
   * exercise the timeout/cancellation contract deterministically without a
   * real network call — set a `delayMs` longer than `request.timeoutMs`, or
   * abort mid-delay.
   */
  delayMs?: number;
  /** What `checkAvailability()` reports. Defaults to always-available. */
  availability?: Partial<ProviderAvailability>;
}

const DEFAULT_CAPABILITIES: ModelCapabilities = {
  streaming: true,
  toolCalls: true,
  structuredOutput: true,
};

const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * Deterministic, network-free ModelProvider for tests and local development
 * without a configured LLM. Never calls any external service.
 */
export class FakeModelProvider implements ModelProvider {
  readonly providerId: string;
  readonly capabilities: ModelCapabilities;

  private readonly responder?: (request: ModelRequest) => ModelResult;
  private readonly queue?: ModelResult[];
  private readonly delayMs: number;
  private readonly availability?: Partial<ProviderAvailability>;
  private callCount = 0;

  constructor(options: FakeModelProviderOptions = {}) {
    this.providerId = options.providerId ?? 'fake';
    this.capabilities = { ...DEFAULT_CAPABILITIES, ...options.capabilities };
    this.delayMs = options.delayMs ?? 0;
    this.availability = options.availability;

    if (typeof options.responses === 'function') {
      this.responder = options.responses;
    } else if (Array.isArray(options.responses)) {
      this.queue = [...options.responses];
    }
  }

  /** Number of times generate()/generateStream() has been called. Useful for test assertions. */
  get callsMade(): number {
    return this.callCount;
  }

  async generate(request: ModelRequest): Promise<ModelResult> {
    const combined = combineAbort(request.signal, request.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      if (combined.signal.aborted) {
        throw this.abortError(combined.reason());
      }

      await this.wait(combined.signal);

      if (combined.signal.aborted) {
        throw this.abortError(combined.reason());
      }

      this.callCount += 1;
      return this.resolveResult(request);
    } finally {
      combined.cleanup();
    }
  }

  async *generateStream(request: ModelRequest): AsyncIterable<ModelStreamEvent> {
    const combined = combineAbort(request.signal, request.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      if (combined.signal.aborted) {
        yield {
          type: 'error',
          error: serializeModelProviderError(this.abortError(combined.reason())),
        };
        return;
      }

      await this.wait(combined.signal);

      if (combined.signal.aborted) {
        yield {
          type: 'error',
          error: serializeModelProviderError(this.abortError(combined.reason())),
        };
        return;
      }

      this.callCount += 1;
      const result = this.resolveResult(request);

      yield { type: 'start', id: result.id, provider: this.providerId, model: result.model };

      const chunks = splitIntoChunks(result.message.content, 3);
      for (const delta of chunks) {
        yield { type: 'text-delta', delta };
      }
      for (const toolCall of result.toolCalls) {
        yield { type: 'tool-call', toolCall };
      }
      yield { type: 'usage', usage: result.usage };
      yield { type: 'finish', finishReason: result.finishReason };
    } finally {
      combined.cleanup();
    }
  }

  async checkAvailability(): Promise<ProviderAvailability> {
    return {
      available: true,
      reachable: true,
      modelInstalled: true,
      configuredModel: 'fake',
      latencyMs: 0,
      ...this.availability,
    };
  }

  private async wait(signal: AbortSignal): Promise<void> {
    if (this.delayMs <= 0) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, this.delayMs);
      timer.unref?.();
      const onAbort = (): void => {
        clearTimeout(timer);
        resolve();
      };
      signal.addEventListener('abort', onAbort, { once: true });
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

  private resolveResult(request: ModelRequest): ModelResult {
    if (this.responder) {
      return this.responder(request);
    }

    if (this.queue) {
      const next = this.queue.shift();
      if (!next) {
        throw new ModelProviderError({
          provider: this.providerId,
          code: 'invalid_request',
          message: 'FakeModelProvider has no more predefined responses queued',
          retryable: false,
        });
      }
      return next;
    }

    return this.defaultResponse(request);
  }

  private defaultResponse(request: ModelRequest): ModelResult {
    const lastUserMessage = [...request.messages].reverse().find((m) => m.role === 'user');
    const content = lastUserMessage
      ? `Fake response to: ${lastUserMessage.content}`
      : 'Fake response';

    return {
      id: `fake-${this.callCount}`,
      provider: this.providerId,
      model: request.model,
      message: { role: 'assistant', content },
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      finishReason: 'stop',
      latencyMs: 0,
    };
  }
}

function splitIntoChunks(text: string, count: number): string[] {
  if (text.length === 0) return [];
  const size = Math.max(1, Math.ceil(text.length / count));
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += size) {
    chunks.push(text.slice(i, i + size));
  }
  return chunks;
}
