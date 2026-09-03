/**
 * Provider-neutral contracts for the future Model Gateway.
 *
 * No file in this package may import a vendor SDK (Anthropic, AWS/Bedrock,
 * Ollama, etc.) — see docs/architecture.md for the full boundary rationale.
 * This milestone defines the contracts and a deterministic fake provider
 * only; no real provider implementation exists yet.
 */

export type ModelMessageRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ModelMessage {
  role: ModelMessageRole;
  content: string;
  /** Present when role is 'tool': the id of the tool call this message answers. */
  toolCallId?: string;
  /** Present when role is 'assistant' and the model requested tool calls. */
  toolCalls?: NormalizedToolCall[];
}

/** A tool definition offered to the model, described as a JSON Schema input shape. */
export interface ModelTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** A tool call as normalized across providers, regardless of each provider's native tool-call wire format. */
export interface NormalizedToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

/** What a given provider/model combination can do. Reported up front, not discovered by trial and error. */
export interface ModelCapabilities {
  streaming: boolean;
  toolCalls: boolean;
  structuredOutput: boolean;
  maxContextTokens?: number;
}

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Estimated cost in USD, when the provider/model has known pricing. */
  estimatedCostUsd?: number;
}

export type ResponseFormat =
  { type: 'text' } | { type: 'json_schema'; schema: Record<string, unknown> };

/** Free-form request metadata for correlation/tracing, e.g. requestId, runId, agentId, operation. */
export type ModelRequestMetadata = Record<string, string>;

export interface ModelRequest {
  model: string;
  messages: ModelMessage[];
  tools?: ModelTool[];
  responseFormat?: ResponseFormat;
  /** Portable control, first-class across every provider. */
  maxOutputTokens?: number;
  /** Portable control, first-class across every provider. */
  temperature?: number;
  metadata?: ModelRequestMetadata;
  /**
   * Escape hatch for parameters that only make sense for one provider (e.g.
   * Ollama's `num_ctx`, `top_k`, `repeat_penalty`). Deliberately untyped and
   * provider-agnostic at this layer so the shared contract never grows
   * vendor-specific fields — each provider validates its own explicit
   * allowlist and rejects anything else with a typed `unsupported_option`
   * error. Never logged: a provider option may carry a value the caller
   * considers sensitive, so only option *names*, never values, may appear
   * in logs or error messages.
   *
   * Portability warning: a request that relies on `providerOptions` to
   * behave correctly is, by construction, not portable across providers —
   * swapping `ollama` for a future `anthropic`/`bedrock` provider may
   * silently ignore or reject those options. Prefer `temperature` and
   * `maxOutputTokens` whenever they suffice.
   */
  providerOptions?: Readonly<Record<string, unknown>>;
  /** Aborts the request. Combined with `timeoutMs` — see `ModelProvider` for the merged-cancellation contract. */
  signal?: AbortSignal;
  /**
   * Hard timeout for the request, in milliseconds. The **provider**, not
   * the caller, is responsible for enforcing this — see `ModelProvider`.
   */
  timeoutMs?: number;
}

export type ModelFinishReason = 'stop' | 'length' | 'tool_calls' | 'content_filter' | 'error';

export interface ModelResult {
  id: string;
  provider: string;
  model: string;
  message: ModelMessage;
  toolCalls: NormalizedToolCall[];
  usage: ModelUsage;
  finishReason: ModelFinishReason;
  latencyMs: number;
}

export type ModelProviderErrorCode =
  | 'timeout'
  | 'cancelled'
  | 'rate_limited'
  | 'invalid_request'
  | 'authentication'
  | 'provider_unavailable'
  /** The configured/requested model is not installed on the provider (e.g. `ollama pull` was never run). */
  | 'model_not_found'
  /** The provider's response could not be parsed into the expected shape (malformed JSON/NDJSON, missing fields). */
  | 'invalid_response'
  /** The response parsed, but failed the caller-supplied Zod schema for structured output. */
  | 'schema_validation_failed'
  /** A `providerOptions` key was not on the provider's explicit allowlist. */
  | 'unsupported_option'
  | 'unknown';

export interface ModelProviderErrorOptions {
  provider: string;
  code: ModelProviderErrorCode;
  message: string;
  retryable?: boolean;
  cause?: unknown;
}

/** Normalized error shape so callers can handle failures the same way regardless of provider. */
export class ModelProviderError extends Error {
  readonly provider: string;
  readonly code: ModelProviderErrorCode;
  readonly retryable: boolean;

  constructor(options: ModelProviderErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'ModelProviderError';
    this.provider = options.provider;
    this.code = options.code;
    this.retryable = options.retryable ?? false;
  }
}

/** A JSON-serializable snapshot of a `ModelProviderError`, safe to put inside a `ModelStreamEvent`. */
export interface SerializedModelProviderError {
  provider: string;
  code: ModelProviderErrorCode;
  message: string;
  retryable: boolean;
}

export function serializeModelProviderError(
  error: ModelProviderError,
): SerializedModelProviderError {
  return {
    provider: error.provider,
    code: error.code,
    message: error.message,
    retryable: error.retryable,
  };
}

/**
 * Normalized streaming events, provider-neutral. A provider that cannot
 * incrementally stream tool-call arguments simply never emits
 * `tool-call-delta` and instead emits one whole `tool-call` event once the
 * call is complete — both are valid, so consumers must not assume
 * `tool-call-delta` always precedes `tool-call`.
 *
 * `generateStream()` never throws for an expected failure (timeout,
 * cancellation, transport error, malformed response) — it yields a
 * terminal `{ type: 'error' }` event instead, so consumers can iterate with
 * a plain `for await` loop without wrapping it in try/catch. It may still
 * throw for a genuine programming error (e.g. calling it with a signal that
 * is not an AbortSignal).
 */
export type ModelStreamEvent =
  | { type: 'start'; id: string; provider: string; model: string }
  | { type: 'text-delta'; delta: string }
  | { type: 'tool-call-delta'; id: string; name?: string; argumentsDelta: string }
  | { type: 'tool-call'; toolCall: NormalizedToolCall }
  | { type: 'usage'; usage: ModelUsage }
  | { type: 'finish'; finishReason: ModelFinishReason }
  | { type: 'error'; error: SerializedModelProviderError };

/**
 * The interface every model provider (fake, Anthropic direct, Anthropic via
 * Bedrock, Ollama, ...) must implement. Agent/workflow code depends only on
 * this interface, never on a concrete provider or vendor SDK.
 *
 * ## Timeout and cancellation contract
 *
 * - The **provider** (not the caller, not the Gateway) is responsible for
 *   enforcing `request.timeoutMs`.
 * - The caller may additionally pass `request.signal`. The provider must
 *   combine both: whichever fires first — the caller's abort or the
 *   provider's internal timeout — cancels the in-flight request.
 * - Caller cancellation and a timeout are distinguishable: cancellation
 *   throws/emits a `ModelProviderError`/`error` event with code
 *   `'cancelled'`; a timeout uses code `'timeout'`.
 * - If `request.signal` is already aborted when the call is made, the
 *   provider must fail immediately with code `'cancelled'` and must not
 *   make a network request.
 * - Every timer and abort listener the provider registers for the call
 *   must be cleaned up before `generate()`/`generateStream()` settles,
 *   success or failure — no leaked timers, no leaked listeners.
 *
 * `packages/model-gateway/src/timeout.ts` (`combineAbort`) implements this
 * once; every provider should use it rather than reimplementing it.
 */
export interface ModelProvider {
  readonly providerId: string;
  readonly capabilities: ModelCapabilities;
  generate(request: ModelRequest): Promise<ModelResult>;
  generateStream(request: ModelRequest): AsyncIterable<ModelStreamEvent>;
  /**
   * Optional: reports whether this provider is currently usable — service
   * reachability and, when applicable, whether the configured model is
   * installed. Not called automatically before every `generate()` (that
   * would double the latency of every call); used explicitly by
   * `ModelGateway.checkAvailability()`, the `/api/v1/model/diagnostics`
   * route, and the `model:check` script.
   */
  checkAvailability?(): Promise<ProviderAvailability>;
}

export interface ProviderAvailability {
  /** True only when the service is reachable AND (if applicable) the configured model is installed. */
  available: boolean;
  reachable: boolean;
  /** Undefined when reachability itself failed, so installation status is unknown rather than false. */
  modelInstalled: boolean | undefined;
  configuredModel: string;
  latencyMs: number | null;
  /** Sanitized, user-safe message — never a raw connection error. */
  message?: string;
}
