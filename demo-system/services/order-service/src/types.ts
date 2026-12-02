import type { Pool } from 'pg';
import type { NatsConnection } from 'nats';
import type { Logger, Tracer } from '@dms/observability';

export interface AppDependencies {
  logger: Logger;
  tracer: Tracer;
  pool: Pool;
  natsConnection: NatsConnection | undefined;
  healthCheckTimeoutMs: number;
  startedAt: number;
  userServiceBaseUrl: string;
  userServiceTimeoutMs: number;
}
