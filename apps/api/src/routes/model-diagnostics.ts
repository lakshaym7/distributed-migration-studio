import type { FastifyInstance } from 'fastify';
import type { AppDependencies } from '../types.js';
import { ModelDiagnosticsService } from '../services/model-diagnostics-service.js';

/**
 * A fixed, harmless local-development diagnostic — not an arbitrary-prompt
 * proxy. The request body is never read: model, prompt, and schema are all
 * server-defined. Single-flight guarded (see ModelDiagnosticsService) so
 * repeated clicks share one in-flight generation rather than launching many.
 */
export async function modelDiagnosticsRoutes(
  fastify: FastifyInstance,
  deps: AppDependencies,
): Promise<void> {
  const service = new ModelDiagnosticsService(
    deps.modelGateway,
    deps.modelConfig.provider,
    deps.modelConfig.model,
  );

  fastify.post('/api/v1/model/diagnostics', async (_request, reply) => {
    const result = await service.run();
    reply.code(result.ok ? 200 : 502);
    return result;
  });
}
