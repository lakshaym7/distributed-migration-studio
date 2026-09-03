import type { FastifyInstance } from 'fastify';
import type { AppDependencies } from '../types.js';
import { getSystemStatus } from '../services/system-status-service.js';

export async function systemStatusRoutes(
  fastify: FastifyInstance,
  deps: AppDependencies,
): Promise<void> {
  fastify.get('/api/v1/system/status', async () =>
    getSystemStatus(
      deps.dependencyCheckers,
      deps.healthCheckTimeoutMs,
      deps.modelGateway,
      deps.modelConfig,
    ),
  );
}
