export type DependencyHealthState = 'healthy' | 'unhealthy' | 'unavailable';

export interface DependencyStatus {
  name: string;
  status: DependencyHealthState;
  latencyMs: number | null;
  message?: string;
}

function round(ms: number): number {
  return Math.round(ms * 100) / 100;
}

/**
 * Same shape/semantics as apps/api's dependency health checks (see
 * apps/api/src/dependencies/measure-check.ts): "unavailable" means the
 * check itself timed out; "unhealthy" means it ran and got a real failure.
 * Small, deliberate duplication rather than a cross-application dependency
 * (demo-system must not depend on apps/api, an application, not a package).
 */
export async function measureDependency(
  name: string,
  timeoutMs: number,
  probe: () => Promise<void>,
  onError: (error: unknown) => void,
): Promise<DependencyStatus> {
  const start = performance.now();
  let timedOut = false;

  try {
    await Promise.race([
      probe(),
      new Promise<never>((_resolve, reject) => {
        const timer = setTimeout(() => {
          timedOut = true;
          reject(new Error('timeout'));
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
    return { name, status: 'healthy', latencyMs: round(performance.now() - start) };
  } catch (error) {
    onError(error);
    if (timedOut) {
      return { name, status: 'unavailable', latencyMs: null, message: 'Health check timed out' };
    }
    return {
      name,
      status: 'unhealthy',
      latencyMs: round(performance.now() - start),
      message: 'Health check failed',
    };
  }
}
