import type { FastifyInstance } from 'fastify';
import { correlationIdFromHeaders } from '@demo/shared';
import { currentTraceparent } from '@dms/observability';
import { createUserRequestSchema } from '../domain/user.js';
import { createUser, findUserByCustomerId, findUserById } from '../domain/user-repository.js';
import type { AppDependencies } from '../types.js';

export async function userRoutes(fastify: FastifyInstance, deps: AppDependencies): Promise<void> {
  fastify.post('/v1/users', async (request, reply) => {
    const parsed = createUserRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: 'invalid_request', message: 'name and a valid email are required' };
    }

    const correlationId = correlationIdFromHeaders(request.headers);
    const client = await deps.pool.connect();
    try {
      await client.query('BEGIN');
      const { user, created } = await createUser(
        client,
        parsed.data,
        correlationId,
        currentTraceparent(),
      );
      await client.query('COMMIT');
      reply.code(created ? 201 : 200);
      return user;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      deps.logger.error({ err: error }, 'create user failed');
      reply.code(500);
      return { error: 'internal_error', message: 'An unexpected error occurred.' };
    } finally {
      client.release();
    }
  });

  // Query-based lookup — used by order-service's synchronous customer
  // validation call. Registered before the path-param route so an exact
  // match on `/v1/users` (no id segment) is unambiguous.
  fastify.get<{ Querystring: { customerId?: string } }>('/v1/users', async (request, reply) => {
    const { customerId } = request.query;
    if (!customerId) {
      reply.code(400);
      return { error: 'invalid_request', message: 'customerId query parameter is required' };
    }
    const user = await findUserByCustomerId(deps.pool, customerId);
    if (!user) {
      reply.code(404);
      return { error: 'not_found', message: 'User not found' };
    }
    return user;
  });

  fastify.get<{ Params: { userId: string } }>('/v1/users/:userId', async (request, reply) => {
    const user = await findUserById(deps.pool, request.params.userId);
    if (!user) {
      reply.code(404);
      return { error: 'not_found', message: 'User not found' };
    }
    return user;
  });
}
