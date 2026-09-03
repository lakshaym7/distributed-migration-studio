import { ModelProviderError } from './types.js';
import type { ModelCapabilities, ModelProvider, ModelRequest, ModelResult } from './types.js';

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
}

const DEFAULT_CAPABILITIES: ModelCapabilities = {
  streaming: false,
  toolCalls: true,
  structuredOutput: true,
};

/**
 * Deterministic, network-free ModelProvider for tests and local development
 * without a configured LLM. Never calls any external service.
 */
export class FakeModelProvider implements ModelProvider {
  readonly providerId: string;
  readonly capabilities: ModelCapabilities;

  private readonly responder?: (request: ModelRequest) => ModelResult;
  private readonly queue?: ModelResult[];
  private callCount = 0;

  constructor(options: FakeModelProviderOptions = {}) {
    this.providerId = options.providerId ?? 'fake';
    this.capabilities = { ...DEFAULT_CAPABILITIES, ...options.capabilities };

    if (typeof options.responses === 'function') {
      this.responder = options.responses;
    } else if (Array.isArray(options.responses)) {
      this.queue = [...options.responses];
    }
  }

  /** Number of times generate() has been called. Useful for test assertions. */
  get callsMade(): number {
    return this.callCount;
  }

  async generate(request: ModelRequest): Promise<ModelResult> {
    if (request.signal?.aborted) {
      throw new ModelProviderError({
        provider: this.providerId,
        code: 'cancelled',
        message: 'Request was aborted before it started',
        retryable: false,
      });
    }

    this.callCount += 1;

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
