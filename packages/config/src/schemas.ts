import { z } from 'zod';

export const nodeEnvSchema = z.enum(['development', 'test', 'production']).default('development');

export const logLevelSchema = z
  .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
  .default('info');

const portSchema = z.coerce.number().int().min(1).max(65535);

export const postgresEnvSchema = z.object({
  POSTGRES_HOST: z.string().min(1).default('localhost'),
  POSTGRES_PORT: portSchema.default(5433),
  POSTGRES_DB: z.string().min(1).default('migration_studio'),
  POSTGRES_USER: z.string().min(1).default('migration_studio'),
  POSTGRES_PASSWORD: z.string().min(1),
});
export type PostgresEnv = z.infer<typeof postgresEnvSchema>;

export const redisEnvSchema = z.object({
  REDIS_HOST: z.string().min(1).default('localhost'),
  REDIS_PORT: portSchema.default(6379),
  REDIS_PASSWORD: z.string().optional(),
});
export type RedisEnv = z.infer<typeof redisEnvSchema>;

export const natsEnvSchema = z.object({
  NATS_URL: z.string().url().default('nats://localhost:4222'),
});
export type NatsEnv = z.infer<typeof natsEnvSchema>;

const baseEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  LOG_LEVEL: logLevelSchema,
});

export const apiEnvSchema = baseEnvSchema
  .merge(postgresEnvSchema)
  .merge(redisEnvSchema)
  .merge(natsEnvSchema)
  .extend({
    API_HOST: z.string().min(1).default('0.0.0.0'),
    API_PORT: portSchema.default(4000),
    HEALTH_CHECK_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),
  });
export type ApiEnv = z.infer<typeof apiEnvSchema>;

export const workerEnvSchema = baseEnvSchema
  .merge(postgresEnvSchema)
  .merge(redisEnvSchema)
  .merge(natsEnvSchema)
  .extend({
    HEALTH_CHECK_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),
  });
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export const webEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  NEXT_PUBLIC_API_URL: z.string().url().default('http://localhost:4000'),
  WEB_PORT: portSchema.default(3000),
});
export type WebEnv = z.infer<typeof webEnvSchema>;
