import type { FastifyInstance } from 'fastify';
import { correlationIdFromHeaders } from '@demo/shared';
import { createOrderRequestSchema } from '../domain/order.js';
import { createOrder } from '../domain/create-order.js';
import { validateCustomer } from '../domain/customer-validation.js';
import { findOrderById } from '../domain/order-repository.js';
import type { AppDependencies } from '../types.js';

export async function orderRoutes(fastify: FastifyInstance, deps: AppDependencies): Promise<void> {
  fastify.post('/v1/orders', async (request, reply) => {
    const idempotencyKeyHeader = request.headers['idempotency-key'];
    if (!idempotencyKeyHeader || Array.isArray(idempotencyKeyHeader)) {
      reply.code(400);
      return { error: 'invalid_request', message: 'Idempotency-Key header is required' };
    }

    const parsed = createOrderRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: 'invalid_request', message: 'customerId and at least one item are required' };
    }

    const correlationId = correlationIdFromHeaders(request.headers);

    try {
      const outcome = await createOrder(
        deps.pool,
        parsed.data,
        idempotencyKeyHeader,
        correlationId,
        (customerId) =>
          validateCustomer(customerId, {
            userServiceBaseUrl: deps.userServiceBaseUrl,
            timeoutMs: deps.userServiceTimeoutMs,
            correlationId,
          }),
      );

      switch (outcome.kind) {
        case 'created':
        case 'replayed':
          reply.code(outcome.status);
          return outcome.order;
        case 'conflict':
          reply.code(409);
          return {
            error: 'idempotency_key_conflict',
            message: 'Idempotency-Key was already used with a different request',
          };
        case 'invalid_customer':
          reply.code(400);
          return {
            error: 'invalid_customer',
            message: 'customerId does not correspond to a known customer',
          };
        case 'dependency_unavailable':
          reply.code(503);
          return {
            error: 'dependency_unavailable',
            message: 'Could not verify the customer right now',
          };
      }
    } catch (error) {
      deps.logger.error({ err: error }, 'create order failed');
      reply.code(500);
      return { error: 'internal_error', message: 'An unexpected error occurred.' };
    }
  });

  fastify.get<{ Params: { orderId: string } }>('/v1/orders/:orderId', async (request, reply) => {
    const order = await findOrderById(deps.pool, request.params.orderId);
    if (!order) {
      reply.code(404);
      return { error: 'not_found', message: 'Order not found' };
    }
    return order;
  });
}
