import { deriveSystemHealthState } from '@dms/shared-types';
import type { SystemStatusResponse } from '@dms/shared-types';
import type { DependencyChecker } from '../dependencies/types.js';
import { runDependencyChecks } from './dependency-report.js';

export async function getSystemStatus(
  checkers: DependencyChecker[],
  timeoutMs: number,
): Promise<SystemStatusResponse> {
  const dependencies = await runDependencyChecks(checkers, timeoutMs);
  return {
    status: deriveSystemHealthState(dependencies),
    checkedAt: new Date().toISOString(),
    dependencies,
  };
}
