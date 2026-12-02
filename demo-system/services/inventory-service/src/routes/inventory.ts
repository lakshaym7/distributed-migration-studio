import type { FastifyInstance } from 'fastify';
import { findProductBySku } from '../domain/reservation.js';
import type { AppDependencies } from '../types.js';

export async function inventoryRoutes(
  fastify: FastifyInstance,
  deps: AppDependencies,
): Promise<void> {
  fastify.get<{ Params: { sku: string } }>('/v1/inventory/:sku', async (request, reply) => {
    const product = await findProductBySku(deps.pool, request.params.sku);
    if (!product) {
      reply.code(404);
      return { error: 'not_found', message: 'Product not found' };
    }
    return product;
  });
}
