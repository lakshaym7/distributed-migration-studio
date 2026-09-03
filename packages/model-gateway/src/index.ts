export type {
  ModelMessageRole,
  ModelMessage,
  ModelTool,
  NormalizedToolCall,
  ModelCapabilities,
  ModelUsage,
  ResponseFormat,
  ModelRequestMetadata,
  ModelRequest,
  ModelFinishReason,
  ModelResult,
  ModelProviderErrorCode,
  ModelProviderErrorOptions,
  ModelProvider,
  ModelStreamEvent,
  SerializedModelProviderError,
  ProviderAvailability,
} from './types.js';
export { ModelProviderError, serializeModelProviderError } from './types.js';

export { FakeModelProvider } from './fake-provider.js';
export type { FakeModelProviderOptions } from './fake-provider.js';

export { OllamaProvider } from './providers/ollama-provider.js';
export type { OllamaProviderConfig } from './providers/ollama-provider.js';

export { ModelGateway } from './gateway.js';
export type { ModelGatewayConfig, GenerateOptions, GenerateResult } from './gateway.js';

export { combineAbort } from './timeout.js';
export type { AbortReason, CombinedAbort } from './timeout.js';

export { NdjsonParser, NdjsonParseError } from './ndjson.js';

export { toJsonSchema, parseAndValidate, StructuredOutputError } from './structured-output.js';

export { diagnosticResponseSchema, buildDiagnosticRequest } from './diagnostics.js';
export type { DiagnosticResponse } from './diagnostics.js';
