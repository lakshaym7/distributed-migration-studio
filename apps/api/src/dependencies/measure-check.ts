import type { DependencyName, DependencyStatus } from '@dms/shared-types';

function round(ms: number): number {
  return Math.round(ms * 100) / 100;
}

/**
 * Runs `probe` with a timeout and turns the outcome into a sanitized
 * DependencyStatus. Never throws: a probe that rejects becomes "unhealthy",
 * a probe that exceeds `timeoutMs` becomes "unavailable". The raw error is
 * handed to `onError` (for safe, detailed logging) but never included in
 * the returned status message — callers of the API only ever see a generic,
 * user-safe message.
 */
export async function measureCheck(
  name: DependencyName,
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
        timer.unref();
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
