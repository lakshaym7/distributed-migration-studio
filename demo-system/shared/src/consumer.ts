import type { Pool, PoolClient } from 'pg';
import type { JetStreamClient, JetStreamManager } from 'nats';
import type { Logger, Tracer } from '@dms/observability';
import { context, contextFromTraceparent } from '@dms/observability';
import { validateEnvelope } from './envelope.js';
import type { EventEnvelope } from './envelope.js';
import { withIdempotentConsumption } from './inbox.js';
import { decodeMessageData, ensureConsumer, getDurableConsumer } from './jetstream.js';

export interface ConsumerLoopOptions {
  jetstream: JetStreamClient;
  jetstreamManager: JetStreamManager;
  streamName: string;
  durableName: string;
  filterSubject: string;
  /** Recorded on the inbox row and in logs. */
  consumerName: string;
  inboxTableName: string;
  pool: Pool;
  logger: Logger;
  tracer: Tracer;
  ackWaitMs?: number;
  maxDeliver?: number;
  /**
   * Runs the business logic for one validated event, using `client` (an
   * already-open transaction) for all queries. Throw to abort — the
   * transaction rolls back and the message is nak'd for redelivery.
   */
  handle: (envelope: EventEnvelope, client: PoolClient) => Promise<void>;
}

export interface ConsumerLoopHandle {
  stop: () => Promise<void>;
}

/**
 * Starts a durable JetStream pull consumer that validates, idempotently
 * processes, and explicitly acks/naks/terms every message. Never crashes
 * the loop on a bad message: a malformed event is term'd (moved out of
 * redelivery) and logged instead of throwing; a business-logic failure is
 * nak'd for bounded redelivery, then term'd once `maxDeliver` is reached.
 * Ack happens only after the local transaction (business effect + inbox
 * row) has committed — a crash or DB error before commit never acks.
 */
export async function startConsumerLoop(options: ConsumerLoopOptions): Promise<ConsumerLoopHandle> {
  const maxDeliver = options.maxDeliver ?? 5;

  await ensureConsumer(options.jetstreamManager, {
    streamName: options.streamName,
    durableName: options.durableName,
    filterSubject: options.filterSubject,
    ackWaitMs: options.ackWaitMs,
    maxDeliver,
  });

  const consumer = await getDurableConsumer(
    options.jetstream,
    options.streamName,
    options.durableName,
  );
  const messages = await consumer.consume();

  const loopPromise = (async () => {
    for await (const msg of messages) {
      let envelope: EventEnvelope;
      try {
        envelope = validateEnvelope(decodeMessageData(msg));
      } catch (error) {
        options.logger.error(
          { err: error, subject: msg.subject, consumer: options.consumerName },
          'malformed event — terminating message without processing',
        );
        msg.term('malformed-event');
        continue;
      }

      const client = await options.pool.connect();
      try {
        await client.query('BEGIN');

        await context.with(contextFromTraceparent(envelope.traceparent), async () => {
          await options.tracer.startActiveSpan(
            `consume ${envelope.eventType}.v${envelope.eventVersion}`,
            async (span) => {
              span.setAttribute('event.id', envelope.eventId);
              span.setAttribute('event.type', envelope.eventType);
              span.setAttribute('event.aggregate_id', envelope.aggregateId);
              span.setAttribute('correlation.id', envelope.correlationId);

              const { processed } = await withIdempotentConsumption(
                client,
                options.inboxTableName,
                options.consumerName,
                envelope.eventId,
                envelope.eventType,
                () => options.handle(envelope, client),
              );

              span.setAttribute('event.duplicate', !processed);
              if (!processed) {
                options.logger.info(
                  {
                    eventId: envelope.eventId,
                    eventType: envelope.eventType,
                    consumer: options.consumerName,
                  },
                  'duplicate event — business effect skipped, acknowledging',
                );
              }
            },
          );
        });

        await client.query('COMMIT');
        msg.ack();
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        const redeliveryCount = msg.info.redeliveryCount;
        options.logger.error(
          {
            err: error,
            eventId: envelope.eventId,
            eventType: envelope.eventType,
            consumer: options.consumerName,
            redeliveryCount,
          },
          'event processing failed',
        );

        if (redeliveryCount >= maxDeliver) {
          msg.term('max-deliver-exceeded');
        } else {
          msg.nak(Math.min(1000 * (redeliveryCount + 1), 10_000));
        }
      } finally {
        client.release();
      }
    }
  })();

  return {
    stop: async () => {
      await messages.close();
      await loopPromise.catch((err: unknown) =>
        options.logger.error({ err }, 'consumer loop stop error'),
      );
    },
  };
}
