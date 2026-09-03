import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import type { AppDependencies } from './types.js';
import { healthRoutes } from './routes/health.js';
import { systemStatusRoutes } from './routes/system-status.js';
import { modelDiagnosticsRoutes } from './routes/model-diagnostics.js';

/**
 * Builds a fully wired Fastify instance without touching process.env or
 * opening any real network connection. All dependency access goes through
 * `deps`, which is why tests can build an app against fake dependency
 * checkers and assert on real HTTP responses.
 */
export async function buildApp(deps: AppDependencies): Promise<FastifyInstance> {
  const fastify = Fastify({ logger: false });

  await fastify.register(cors, { origin: true });

  await fastify.register(healthRoutes, deps);
  await fastify.register(systemStatusRoutes, deps);
  await fastify.register(modelDiagnosticsRoutes, deps);

  fastify.setErrorHandler((error, request, reply) => {
    deps.logger.error(
      { err: error, path: request.url, method: request.method },
      'unhandled route error',
    );
    reply.code(500).send({
      error: 'internal_server_error',
      message: 'An unexpected error occurred.',
    });
  });

  fastify.setNotFoundHandler((request, reply) => {
    reply
      .code(404)
      .send({ error: 'not_found', message: `Route ${request.method} ${request.url} not found.` });
  });

  return fastify;
}
