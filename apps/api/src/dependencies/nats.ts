import type { NatsConnection } from 'nats';
import type { Logger } from '@dms/observability';
import { measureCheck } from './measure-check.js';
import type { DependencyChecker } from './types.js';

export function createNatsChecker(connection: NatsConnection, logger: Logger): DependencyChecker {
  return {
    name: 'nats',
    async check(timeoutMs) {
      return measureCheck(
        'nats',
        timeoutMs,
        async () => {
          await connection.rtt();
        },
        (error) => logger.error({ err: error }, 'nats health check failed'),
      );
    },
  };
}
