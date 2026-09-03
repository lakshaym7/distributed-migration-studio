import type { FastifyInstance } from 'fastify';
import type { AppDependencies } from '../types.js';
import { getLiveness } from '../services/liveness-service.js';
import { getReadiness } from '../services/readiness-service.js';

export async function healthRoutes(fastify: FastifyInstance, deps: AppDependencies): Promise<void> {
  fastify.get('/health/live', async () => getLiveness(deps.startedAt));

  fastify.get('/health/ready', async (_request, reply) => {
    const result = await getReadiness(deps.dependencyCheckers, deps.healthCheckTimeoutMs);
    reply.code(result.ready ? 200 : 503);
    return result;
  });
}
