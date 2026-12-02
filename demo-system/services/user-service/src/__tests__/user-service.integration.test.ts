/**
 * Requires real Postgres (migrated) + NATS: `pnpm demo:infra:up && pnpm demo:migrate`.
 * Not part of `pnpm test` — run via `pnpm demo:test:integration`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { connect } from 'nats';
import type { NatsConnection } from 'nats';
import { createLogger, createNoopTracer } from '@dms/observability';
import { loadDemoServiceEnv } from '@dms/config';
import { DEMO_STREAM_NAME, DEMO_STREAM_SUBJECTS, ensureStream } from '@demo/shared';
import { buildApp } from '../app.js';
import type { AppDependencies } from '../types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../../../../.env') });

const env = loadDemoServiceEnv('user-service', 'USER_SERVICE', 4001);
const logger = createLogger({ serviceName: 'user-service-integration-test', level: 'silent' });

let pool: Pool;
let natsConnection: NatsConnection;
let deps: AppDependencies;

beforeAll(async () => {
  pool = new Pool({
    host: env.db.host,
    port: env.db.port,
    database: env.db.database,
    user: env.db.user,
    password: env.db.password,
  });
  natsConnection = await connect({ servers: env.natsUrl, timeout: 5000 });
  const jsm = await natsConnection.jetstreamManager();
  await ensureStream(jsm, { name: DEMO_STREAM_NAME, subjects: DEMO_STREAM_SUBJECTS });
  deps = {
    logger,
    tracer: createNoopTracer(),
    pool,
    natsConnection,
    healthCheckTimeoutMs: 2000,
    startedAt: Date.now(),
  };
});

afterAll(async () => {
  await Promise.allSettled([pool.end(), natsConnection.close()]);
});

describe('user-service against real infrastructure', () => {
  it('reports ready when postgres and nats are both reachable', async () => {
    const app = await buildApp(deps);
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(200);
    await app.close();
  });

  it('creates a user, commits a matching outbox row, and returns it via GET', async () => {
    const app = await buildApp(deps);
    const email = `ada-${crypto.randomUUID()}@example.com`;

    const createResponse = await app.inject({
      method: 'POST',
      url: '/v1/users',
      payload: { name: 'Ada Lovelace', email },
    });
    expect(createResponse.statusCode).toBe(201);
    const created = createResponse.json();
    expect(created.userId).toBeTruthy();
    expect(created.customerId).toBeTruthy();

    const getResponse = await app.inject({ method: 'GET', url: `/v1/users/${created.userId}` });
    expect(getResponse.statusCode).toBe(200);
    expect(getResponse.json()).toEqual(created);

    const outboxRow = await pool.query(
      'SELECT event_type, aggregate_id FROM outbox_events WHERE aggregate_id = $1',
      [created.userId],
    );
    expect(outboxRow.rows).toHaveLength(1);
    expect(outboxRow.rows[0].event_type).toBe('UserCreated');

    await app.close();
  });

  it('creating a user with an already-registered email is idempotent — returns the existing user, no duplicate row', async () => {
    const app = await buildApp(deps);
    const email = `dup-${crypto.randomUUID()}@example.com`;

    const first = await app.inject({
      method: 'POST',
      url: '/v1/users',
      payload: { name: 'First', email },
    });
    expect(first.statusCode).toBe(201);

    const second = await app.inject({
      method: 'POST',
      url: '/v1/users',
      payload: { name: 'First Again', email },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().userId).toBe(first.json().userId);

    const rows = await pool.query('SELECT count(*)::int AS count FROM users WHERE email = $1', [
      email,
    ]);
    expect(rows.rows[0].count).toBe(1);

    await app.close();
  });

  it('the outbox publisher eventually publishes UserCreated to NATS JetStream', async () => {
    const app = await buildApp(deps);
    const email = `publish-${crypto.randomUUID()}@example.com`;

    const createResponse = await app.inject({
      method: 'POST',
      url: '/v1/users',
      payload: { name: 'Publish Me', email },
    });
    const userId = createResponse.json().userId as string;

    // The real outbox publisher loop only runs in the actual service
    // process (index.ts), not in this in-process test app — so drive one
    // publish cycle directly against the same table to prove the row is
    // publishable, matching what the real publisher would do.
    const { startOutboxPublisher } = await import('@demo/shared');
    const handle = startOutboxPublisher({
      pool,
      jetstream: natsConnection.jetstream(),
      subjectFor: (await import('@demo/shared')).subjectForEventType,
      producer: 'user-service',
      logger,
      tracer: createNoopTracer(),
      pollIntervalMs: 50,
    });

    await new Promise((resolve) => setTimeout(resolve, 300));
    await handle.stop();

    const row = await pool.query('SELECT published_at FROM outbox_events WHERE aggregate_id = $1', [
      userId,
    ]);
    expect(row.rows[0].published_at).not.toBeNull();

    await app.close();
  });
});
