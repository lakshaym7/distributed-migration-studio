import type { DependencyStatus } from '@dms/shared-types';
import type { DependencyChecker } from '../dependencies/types.js';

/** Runs every checker concurrently; a slow or failing checker never blocks the others. */
export async function runDependencyChecks(
  checkers: DependencyChecker[],
  timeoutMs: number,
): Promise<DependencyStatus[]> {
  return Promise.all(checkers.map((checker) => checker.check(timeoutMs)));
}
