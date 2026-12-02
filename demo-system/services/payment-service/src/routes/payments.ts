import type { FastifyInstance } from 'fastify';
import { findAuthorizationByOrderId } from '../domain/authorization-repository.js';
import type { AppDependencies } from '../types.js';

export async function paymentRoutes(
  fastify: FastifyInstance,
  deps: AppDependencies,
): Promise<void> {
  fastify.get<{ Params: { orderId: string } }>('/v1/payments/:orderId', async (request, reply) => {
    const record = await findAuthorizationByOrderId(deps.pool, request.params.orderId);
    if (!record) {
      reply.code(404);
      return { error: 'not_found', message: 'Authorization record not found' };
    }
    return record;
  });
}
