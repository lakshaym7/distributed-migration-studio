import type { Redis } from 'ioredis';
import type { Logger } from '@dms/observability';
import { measureCheck } from './measure-check.js';
import type { DependencyChecker } from './types.js';

export function createRedisChecker(client: Redis, logger: Logger): DependencyChecker {
  return {
    name: 'redis',
    async check(timeoutMs) {
      return measureCheck(
        'redis',
        timeoutMs,
        async () => {
          await client.ping();
        },
        (error) => logger.error({ err: error }, 'redis health check failed'),
      );
    },
  };
}
