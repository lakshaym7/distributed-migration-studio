import type { Pool, PoolClient } from 'pg';
import type { JetStreamClient } from 'nats';
import type { Logger, Tracer } from '@dms/observability';
import { buildEnvelope } from './envelope.js';
import { encodeEnvelope } from './jetstream.js';

/**
 * Transactional outbox: the business change and this insert must happen in
 * the same PostgreSQL transaction the caller is already running. `id`
 * becomes the event's stable `eventId` — generate it with
 * `crypto.randomUUID()` before the insert, not inside this function, so the
 * caller can also use it for logging/return values.
 */
export interface OutboxInsert {
  id: string;
  aggregateId: string;
  eventType: string;
  eventVersion: number;
  payload: unknown;
  correlationId: string;
  causationId?: string;
  traceparent?: string;
}

export async function insertOutboxEvent(
  client: PoolClient,
  tableName: string,
  event: OutboxInsert,
): Promise<void> {
  await client.query(
    `INSERT INTO ${tableName}
       (id, aggregate_id, event_type, event_version, payload, correlation_id, causation_id, traceparent)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      event.id,
      event.aggregateId,
      event.eventType,
      event.eventVersion,
      JSON.stringify(event.payload),
      event.correlationId,
      event.causationId ?? null,
      event.traceparent ?? null,
    ],
  );
}

export interface OutboxPublisherOptions {
  pool: Pool;
  jetstream: JetStreamClient;
  /** Maps an eventType (e.g. "OrderCreated") to its NATS subject (e.g. "demo.orders.created"). */
  subjectFor: (eventType: string) => string;
  producer: string;
  logger: Logger;
  tracer: Tracer;
  tableName?: string;
  batchSize?: number;
  pollIntervalMs?: number;
}

export interface OutboxPublisherHandle {
  stop: () => Promise<void>;
}

interface OutboxRow {
  id: string;
  aggregate_id: string;
  event_type: string;
  event_version: number;
  payload: unknown;
  correlation_id: string;
  causation_id: string | null;
  traceparent: string | null;
}

function sanitizeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > 500 ? `${message.slice(0, 500)}…` : message;
}

/**
 * Polls unpublished outbox rows in bounded batches and publishes them to
 * JetStream. Safe for multiple concurrent publisher loops/processes:
 * `FOR UPDATE SKIP LOCKED` means two loops racing on the same table simply
 * split the work, never double-claim a row.
 *
 * At-least-once, by design: the NATS publish and the `published_at` update
 * happen as two separate steps inside one transaction. If the process
 * crashes between the broker acking the publish and that transaction
 * committing, the row is still `published_at IS NULL` on restart and gets
 * published again. Consumers must be idempotent (see `inbox.ts`) — this
 * package makes no exactly-once claim and does not attempt a distributed
 * transaction between PostgreSQL and NATS.
 */
export function startOutboxPublisher(options: OutboxPublisherOptions): OutboxPublisherHandle {
  const tableName = options.tableName ?? 'outbox_events';
  const batchSize = options.batchSize ?? 20;
  const pollIntervalMs = options.pollIntervalMs ?? 500;

  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let tickPromise: Promise<void> = Promise.resolve();

  async function publishRow(client: PoolClient, row: OutboxRow): Promise<void> {
    await options.tracer.startActiveSpan(
      `publish ${row.event_type}.v${row.event_version}`,
      async (span) => {
        span.setAttribute('event.id', row.id);
        span.setAttribute('event.type', row.event_type);
        span.setAttribute('event.aggregate_id', row.aggregate_id);

        const traceparent = row.traceparent ?? undefined;
        const envelope = buildEnvelope({
          eventId: row.id,
          eventType: row.event_type,
          eventVersion: row.event_version,
          aggregateId: row.aggregate_id,
          correlationId: row.correlation_id,
          causationId: row.causation_id ?? undefined,
          traceparent,
          producer: options.producer,
          payload: row.payload,
        });

        try {
          const subject = options.subjectFor(row.event_type);
          await options.jetstream.publish(subject, encodeEnvelope(envelope), { msgID: row.id });
          await client.query(
            `UPDATE ${tableName} SET published_at = now(), attempts = attempts + 1 WHERE id = $1`,
            [row.id],
          );
          span.setStatus('ok');
        } catch (error) {
          span.recordException(error);
          span.setStatus('error');
          options.logger.error(
            { err: error, eventId: row.id, eventType: row.event_type },
            'outbox publish failed — will retry on next poll',
          );
          await client.query(
            `UPDATE ${tableName} SET attempts = attempts + 1, last_error = $2 WHERE id = $1`,
            [row.id, sanitizeError(error)],
          );
        }
      },
    );
  }

  async function tick(): Promise<void> {
    const client = await options.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<OutboxRow>(
        `SELECT id, aggregate_id, event_type, event_version, payload, correlation_id, causation_id, traceparent
         FROM ${tableName}
         WHERE published_at IS NULL
         ORDER BY created_at
         LIMIT $1
         FOR UPDATE SKIP LOCKED`,
        [batchSize],
      );

      for (const row of rows) {
        await publishRow(client, row);
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      options.logger.error({ err: error }, 'outbox publisher tick failed');
    } finally {
      client.release();
    }
  }

  function scheduleNext(): void {
    if (stopped) return;
    timer = setTimeout(() => {
      tickPromise = tick()
        .catch((err: unknown) => options.logger.error({ err }, 'unexpected outbox tick error'))
        .finally(scheduleNext);
    }, pollIntervalMs);
    timer.unref?.();
  }

  scheduleNext();

  return {
    stop: async () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      await tickPromise;
    },
  };
}
