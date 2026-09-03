import type { Pool } from 'pg';
import type { Logger } from '@dms/observability';
import { measureCheck } from './measure-check.js';
import type { DependencyChecker } from './types.js';

export function createPostgresChecker(pool: Pool, logger: Logger): DependencyChecker {
  return {
    name: 'postgres',
    async check(timeoutMs) {
      return measureCheck(
        'postgres',
        timeoutMs,
        async () => {
          await pool.query('SELECT 1');
        },
        (error) => logger.error({ err: error }, 'postgres health check failed'),
      );
    },
  };
}
