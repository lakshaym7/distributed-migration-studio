import {
  ModelProviderError,
  buildDiagnosticRequest,
  diagnosticResponseSchema,
} from '@dms/model-gateway';
import type { ModelGateway } from '@dms/model-gateway';
import type { ModelDiagnosticsResponse } from '@dms/shared-types';
import { SingleFlightGuard } from './single-flight.js';

/**
 * Runs the one fixed, server-defined diagnostic generation request. The
 * caller supplies nothing — no prompt, model, base URL, tools, or provider
 * options — those all come from validated app configuration
 * (`buildDiagnosticRequest`). Single-flight guarded: a request that arrives
 * while a diagnostic is already running shares that same in-flight result
 * instead of starting a second local generation.
 */
export class ModelDiagnosticsService {
  private readonly guard = new SingleFlightGuard<ModelDiagnosticsResponse>();

  constructor(
    private readonly gateway: ModelGateway,
    private readonly provider: string,
    private readonly model: string,
  ) {}

  get isRunning(): boolean {
    return this.guard.isRunning;
  }

  async run(): Promise<ModelDiagnosticsResponse> {
    return this.guard.run(() => this.execute());
  }

  private async execute(): Promise<ModelDiagnosticsResponse> {
    const request = buildDiagnosticRequest(this.model, this.provider);

    try {
      const result = await this.gateway.generate(request, {
        responseSchema: diagnosticResponseSchema,
        correlation: { operation: 'model-diagnostics' },
      });

      return {
        ok: true,
        provider: this.provider,
        model: this.model,
        latencyMs: result.latencyMs,
        checkedAt: new Date().toISOString(),
        result: result.structuredOutput,
      };
    } catch (error) {
      const normalized = error instanceof ModelProviderError ? error : undefined;
      return {
        ok: false,
        provider: this.provider,
        model: this.model,
        latencyMs: null,
        checkedAt: new Date().toISOString(),
        error: {
          code: normalized?.code ?? 'unknown',
          message: normalized?.message ?? 'Diagnostic failed unexpectedly',
        },
      };
    }
  }
}
