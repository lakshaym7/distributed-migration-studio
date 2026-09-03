import type { Logger } from '@dms/observability';

export interface ShutdownResource {
  name: string;
  close: () => Promise<void>;
}

/**
 * Builds an idempotent shutdown function: closes every resource
 * concurrently, logs (but does not throw on) individual close failures, and
 * exits once all attempts have settled. A second invocation while the first
 * is still running — e.g. SIGTERM immediately followed by SIGINT — is a
 * no-op.
 */
export function createShutdownHandler(
  resources: ShutdownResource[],
  logger: Logger,
  exit: (code: number) => void = process.exit,
): (signal: string) => Promise<void> {
  let shuttingDown = false;

  return async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    logger.info({ signal }, 'shutting down worker');

    const results = await Promise.allSettled(resources.map((resource) => resource.close()));

    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        logger.error(
          { err: result.reason, resource: resources[index]?.name },
          'error while closing resource',
        );
      }
    });

    logger.info('worker shutdown complete');
    exit(0);
  };
}
