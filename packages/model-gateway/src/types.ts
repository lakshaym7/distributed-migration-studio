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
  maxOutputTokens?: number;
  temperature?: number;
  metadata?: ModelRequestMetadata;
  /** Aborts the request. Providers must respect this promptly. */
  signal?: AbortSignal;
  /** Hard timeout for the request, in milliseconds. */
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

/**
 * The interface every model provider (fake, Anthropic direct, Anthropic via
 * Bedrock, Ollama, ...) must implement. Agent/workflow code depends only on
 * this interface, never on a concrete provider or vendor SDK.
 */
export interface ModelProvider {
  readonly providerId: string;
  readonly capabilities: ModelCapabilities;
  generate(request: ModelRequest): Promise<ModelResult>;
}
