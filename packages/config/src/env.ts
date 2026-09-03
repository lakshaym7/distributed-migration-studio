import type { z } from 'zod';
import { ConfigValidationError } from './errors.js';
import { apiEnvSchema, modelCliEnvSchema, webEnvSchema, workerEnvSchema } from './schemas.js';
import type { ApiEnv, ModelCliEnv, WebEnv, WorkerEnv } from './schemas.js';

function parse<T extends z.ZodTypeAny>(
  schema: T,
  source: string,
  env: NodeJS.ProcessEnv,
): z.infer<T> {
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new ConfigValidationError(source, result.error);
  }
  return result.data;
}

/**
 * Loads and validates the environment required by apps/api. Call this once
 * at process startup — this is the only place apps/api should read
 * `process.env` from.
 */
export function loadApiEnv(env: NodeJS.ProcessEnv = process.env): ApiEnv {
  return parse(apiEnvSchema, 'api', env);
}

/**
 * Loads and validates the environment required by apps/worker. Call this
 * once at process startup — this is the only place apps/worker should read
 * `process.env` from.
 */
export function loadWorkerEnv(env: NodeJS.ProcessEnv = process.env): WorkerEnv {
  return parse(workerEnvSchema, 'worker', env);
}

/**
 * Loads and validates the environment required by apps/web's server-side
 * code. Note that `NEXT_PUBLIC_*` values are also inlined at build time by
 * Next.js; this loader exists so a misconfigured dev/server environment
 * fails fast with the same readable error as the other apps.
 */
export function loadWebEnv(env: NodeJS.ProcessEnv = process.env): WebEnv {
  return parse(webEnvSchema, 'web', env);
}

/**
 * Loads and validates just the model-related environment — used by the
 * standalone `model:check`/`model:smoke` scripts, which need
 * `OLLAMA_BASE_URL`/`OLLAMA_MODEL`/etc. but not Postgres/Redis/NATS
 * credentials.
 */
export function loadModelEnv(env: NodeJS.ProcessEnv = process.env): ModelCliEnv {
  return parse(modelCliEnvSchema, 'model', env);
}
