import type { FastifyInstance } from 'fastify';
import { findNotificationsByOrderId } from '../domain/notification-repository.js';
import type { AppDependencies } from '../types.js';

export async function notificationRoutes(
  fastify: FastifyInstance,
  deps: AppDependencies,
): Promise<void> {
  fastify.get<{ Querystring: { orderId?: string } }>(
    '/v1/notifications',
    async (request, reply) => {
      const { orderId } = request.query;
      if (!orderId) {
        reply.code(400);
        return { error: 'invalid_request', message: 'orderId query parameter is required' };
      }
      return findNotificationsByOrderId(deps.pool, orderId);
    },
  );
}
