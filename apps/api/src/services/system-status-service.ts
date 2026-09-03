import { deriveSystemHealthState } from '@dms/shared-types';
import type { SystemStatusResponse } from '@dms/shared-types';
import type { ModelGateway } from '@dms/model-gateway';
import type { DependencyChecker } from '../dependencies/types.js';
import { runDependencyChecks } from './dependency-report.js';
import { getModelStatus } from './model-status-service.js';

export async function getSystemStatus(
  checkers: DependencyChecker[],
  timeoutMs: number,
  modelGateway: ModelGateway,
  modelConfig: { provider: string; model: string },
): Promise<SystemStatusResponse> {
  const [dependencies, model] = await Promise.all([
    runDependencyChecks(checkers, timeoutMs),
    getModelStatus(modelGateway, modelConfig.provider, modelConfig.model),
  ]);

  return {
    // Overall status reflects infrastructure only — model readiness is
    // reported alongside, not folded in (see modelProviderStatusSchema).
    status: deriveSystemHealthState(dependencies),
    checkedAt: new Date().toISOString(),
    dependencies,
    model,
  };
}
