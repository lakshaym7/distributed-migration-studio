import type { DependencyStatus, DependencyName } from '@dms/shared-types';

/**
 * Injected into route handlers via buildApp() so tests can supply fakes
 * instead of talking to real Postgres/Redis/NATS.
 */
export interface DependencyChecker {
  readonly name: DependencyName;
  check(timeoutMs: number): Promise<DependencyStatus>;
}
