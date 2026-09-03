import type { ReadinessResponse } from '@dms/shared-types';
import type { DependencyChecker } from '../dependencies/types.js';
import { runDependencyChecks } from './dependency-report.js';

/** Ready only when every required dependency reports healthy. */
export async function getReadiness(
  checkers: DependencyChecker[],
  timeoutMs: number,
): Promise<ReadinessResponse> {
  const checks = await runDependencyChecks(checkers, timeoutMs);
  return {
    ready: checks.every((check) => check.status === 'healthy'),
    checkedAt: new Date().toISOString(),
    checks,
  };
}
