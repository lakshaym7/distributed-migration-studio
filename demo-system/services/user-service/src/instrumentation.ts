import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import { startTracing } from '@dms/observability';

// Same shared-root-.env convention as apps/api (see apps/api/src/index.ts).
// dist -> user-service -> services -> demo-system -> repo root.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../../../.env') });

// Must run — and finish sdk.start() — before fastify/pg/nats are imported
// anywhere else in the process, so index.ts's first import is this file.
export const tracingHandle = startTracing({
  serviceName: 'user-service',
  otlpEndpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? 'http://localhost:4318',
});
