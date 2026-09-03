import type { z } from 'zod';
import type { CorrelationContext, Logger } from '@dms/observability';
import { ModelProviderError } from './types.js';
import type {
  ModelProvider,
  ModelRequest,
  ModelResult,
  ModelStreamEvent,
  ProviderAvailability,
} from './types.js';
import { parseAndValidate, StructuredOutputError } from './structured-output.js';

function round(ms: number): number {
  return Math.round(ms * 100) / 100;
}

export interface ModelGatewayConfig {
  providers: ModelProvider[];
  /** Provider used when a call doesn't specify one. Must be one of `providers`. Never a paid provider by accident — this comes from validated config, not a hardcoded default. */
  defaultProviderId: string;
  logger: Logger;
}

export interface GenerateOptions<T = unknown> {
  /** When supplied, the response is parsed as JSON and validated against this schema; the typed result is returned as `structuredOutput`, or a `schema_validation_failed`/`invalid_response` error is thrown. */
  responseSchema?: z.ZodType<T>;
  /** Threaded onto every log line for this call via `Logger.withCorrelation`. */
  correlation?: CorrelationContext;
  /** Overrides `defaultProviderId` for this call only. */
  providerId?: string;
}

export type GenerateResult<T = unknown> = ModelResult & { structuredOutput?: T };

/**
 * The single entry point application code uses to talk to a model,
 * regardless of which provider is configured. Framework-free by design —
 * no Fastify, no React, no MCP, no agent-specific prompts. It resolves a
 * registered provider, checks the request against that provider's
 * capabilities, calls it, validates structured output when asked, logs
 * correlated metadata (never prompts or full responses), and normalizes
 * every failure into a `ModelProviderError`. It never falls back to a
 * different provider — an unavailable or misconfigured provider is a
 * reported error, not a silent switch to another one.
 */
export class ModelGateway {
  private readonly providers = new Map<string, ModelProvider>();
  private readonly defaultProviderId: string;
  private readonly logger: Logger;

  constructor(config: ModelGatewayConfig) {
    this.logger = config.logger;
    this.defaultProviderId = config.defaultProviderId;
    for (const provider of config.providers) {
      this.register(provider);
    }
    if (!this.providers.has(this.defaultProviderId)) {
      throw new ModelProviderError({
        provider: this.defaultProviderId,
        code: 'provider_unavailable',
        message: `Default provider "${this.defaultProviderId}" was not registered with the gateway`,
        retryable: false,
      });
    }
  }

  /** Registers (or replaces) a provider by its stable `providerId`. */
  register(provider: ModelProvider): void {
    this.providers.set(provider.providerId, provider);
  }

  listProviderIds(): string[] {
    return [...this.providers.keys()];
  }

  async checkAvailability(providerId?: string): Promise<ProviderAvailability> {
    const provider = this.resolve(providerId);
    if (!provider.checkAvailability) {
      return {
        available: true,
        reachable: true,
        modelInstalled: undefined,
        configuredModel: 'n/a',
        latencyMs: null,
        message: 'Provider does not report availability',
      };
    }
    return provider.checkAvailability();
  }

  async generate<T = unknown>(
    request: ModelRequest,
    options: GenerateOptions<T> = {},
  ): Promise<GenerateResult<T>> {
    const provider = this.resolve(options.providerId);
    this.assertCapabilities(provider, request);
    const log = options.correlation
      ? this.logger.withCorrelation(options.correlation)
      : this.logger;
    const start = performance.now();

    try {
      const result = await provider.generate(request);
      const latencyMs = round(performance.now() - start);

      let structuredOutput: T | undefined;
      if (options.responseSchema) {
        structuredOutput = this.validateStructuredOutput(
          result.message.content,
          options.responseSchema,
          provider.providerId,
        );
      }

      // requestId/runId/agentId/operation are already attached via
      // log.withCorrelation() above — not repeated here, so they appear
      // exactly once in the emitted line rather than twice.
      log.info(
        {
          provider: provider.providerId,
          model: request.model,
          latencyMs,
          finishReason: result.finishReason,
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          structuredOutputRequested: request.responseFormat?.type === 'json_schema',
          toolCallCount: result.toolCalls.length,
        },
        'model generation completed',
      );

      return {
        ...result,
        latencyMs,
        ...(structuredOutput !== undefined ? { structuredOutput } : {}),
      };
    } catch (error) {
      const normalized = this.normalizeError(error, provider.providerId);
      log.error(
        {
          provider: provider.providerId,
          model: request.model,
          errorCategory: normalized.code,
        },
        'model generation failed',
      );
      throw normalized;
    }
  }

  async *generateStream(
    request: ModelRequest,
    options: Omit<GenerateOptions, 'responseSchema'> = {},
  ): AsyncIterable<ModelStreamEvent> {
    const provider = this.resolve(options.providerId);
    this.assertCapabilities(provider, request);
    const log = options.correlation
      ? this.logger.withCorrelation(options.correlation)
      : this.logger;
    const start = performance.now();
    let toolCallCount = 0;
    let finishReason: string | undefined;

    for await (const event of provider.generateStream(request)) {
      if (event.type === 'tool-call') toolCallCount += 1;
      if (event.type === 'finish') finishReason = event.finishReason;
      if (event.type === 'error') {
        log.error(
          {
            provider: provider.providerId,
            model: request.model,
            errorCategory: event.error.code,
          },
          'model generation failed',
        );
      }
      yield event;
    }

    log.info(
      {
        provider: provider.providerId,
        model: request.model,
        latencyMs: round(performance.now() - start),
        finishReason,
        toolCallCount,
      },
      'model stream completed',
    );
  }

  private resolve(providerId?: string): ModelProvider {
    const id = providerId ?? this.defaultProviderId;
    const provider = this.providers.get(id);
    if (!provider) {
      throw new ModelProviderError({
        provider: id,
        code: 'provider_unavailable',
        message: `Unknown model provider "${id}"`,
        retryable: false,
      });
    }
    return provider;
  }

  private assertCapabilities(provider: ModelProvider, request: ModelRequest): void {
    if (request.tools && request.tools.length > 0 && !provider.capabilities.toolCalls) {
      throw new ModelProviderError({
        provider: provider.providerId,
        code: 'invalid_request',
        message: `Provider "${provider.providerId}" does not support tool calls`,
        retryable: false,
      });
    }
    if (request.responseFormat?.type === 'json_schema' && !provider.capabilities.structuredOutput) {
      throw new ModelProviderError({
        provider: provider.providerId,
        code: 'invalid_request',
        message: `Provider "${provider.providerId}" does not support structured output`,
        retryable: false,
      });
    }
  }

  private validateStructuredOutput<T>(
    content: string,
    schema: z.ZodType<T>,
    providerId: string,
  ): T {
    try {
      return parseAndValidate(content, schema);
    } catch (error) {
      if (error instanceof StructuredOutputError) {
        throw new ModelProviderError({
          provider: providerId,
          code: error.kind === 'parse' ? 'invalid_response' : 'schema_validation_failed',
          message: error.message,
          retryable: false,
        });
      }
      throw error;
    }
  }

  private normalizeError(error: unknown, providerId: string): ModelProviderError {
    if (error instanceof ModelProviderError) return error;
    return new ModelProviderError({
      provider: providerId,
      code: 'unknown',
      message: 'Model generation failed unexpectedly',
      retryable: false,
      cause: error,
    });
  }
}
