import type { FastifyInstance } from 'fastify';
import { measureDependency } from '@demo/shared';
import type { AppDependencies } from '../types.js';

export async function healthRoutes(fastify: FastifyInstance, deps: AppDependencies): Promise<void> {
  fastify.get('/health/live', async () => ({
    status: 'ok',
    uptimeSeconds: Math.round((Date.now() - deps.startedAt) / 1000),
  }));

  fastify.get('/health/ready', async (_request, reply) => {
    const checks = await Promise.all([
      measureDependency(
        'postgres',
        deps.healthCheckTimeoutMs,
        async () => {
          await deps.pool.query('SELECT 1');
        },
        (err) => deps.logger.error({ err }, 'postgres health check failed'),
      ),
      measureDependency(
        'nats',
        deps.healthCheckTimeoutMs,
        async () => {
          if (!deps.natsConnection) throw new Error('no NATS connection');
          await deps.natsConnection.rtt();
        },
        (err) => deps.logger.error({ err }, 'nats health check failed'),
      ),
    ]);

    const ready = checks.every((c) => c.status === 'healthy');
    reply.code(ready ? 200 : 503);
    return { ready, checkedAt: new Date().toISOString(), checks };
  });
}
